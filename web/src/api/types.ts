/**
 * TypeScript contracts mirroring FinSim backend DTOs 1:1:
 * - finsim-api: TransferDtos, AuthorizationDtos, FaultRuleDto
 * - finsim-registry: Institution, Network, NetworkDirectory
 * - finsim-core: TransferState, PendingAction, AuthorizationState
 * - finsim-sim: FaultType
 */

export type TransferState =
  | "CREATED"
  | "ACCEPTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "REJECTED"
  | "UNKNOWN";

export type PendingAction =
  | "NONE"
  | "RETRY_CREDIT"
  | "REVERSE_DEBIT"
  | "QUERY_DISPENSE"
  | "COMPENSATE_UNFULFILLED";

export type FaultType = "DELAY" | "TIMEOUT" | "DUPLICATE_DELIVERY";

export type FaultStage =
  | "DEBIT"
  | "DEBIT_SOURCE"
  | "CREDIT"
  | "CREDIT_DESTINATION"
  | "RESOLVE_CREDIT"
  | "REVERSAL"
  | "RESOLVE_REVERSAL"
  | "ATM_DISPENSE"
  | "QUERY_DISPENSE"
  | "COMPENSATE_UNFULFILLED";

export type FaultBehavior = "BEFORE_PROCESSING" | "RESPONSE_LOST_AFTER_PROCESSING";

export type Capability =
  | "ACCOUNT_DEBIT"
  | "ACCOUNT_CREDIT"
  | "STATUS_QUERY"
  | "CASH_DISPENSE"
  | "ACCOUNT_INQUIRY";

export type InstitutionType = "BANK" | "MERCHANT" | "PAYMENT_GATEWAY" | "ATM" | "CUSTOM";

export type InstitutionStatus = "ACTIVE" | "SUSPENDED";

export type AtmDispenseStatus =
  | "DISPENSED"
  | "PARTIALLY_DISPENSED"
  | "NOT_DISPENSED"
  | "DIAGNOSTICS_PENDING";

export interface AtmDispenseRequest {
  transactionId: string;
  terminalId: string;
  money: MoneyDto;
  reference: string;
  provenance: string;
}

export interface DispenseResult {
  eventType: "DISPENSE_STATUS_CONFIRMED" | "DISPENSE_DIAGNOSTICS_PENDING";
  terminalId: string;
  transactionId: string;
  currency: string;
  requestedAmount: string;
  dispensedAmount: string;
  unfulfilledAmount: string;
  status: AtmDispenseStatus;
  reasonCode?: string;
  provenance: string;
}

export interface AtmWithdrawalRequest {
  from: AccountRefDto;
  terminalId: string;
  money: MoneyDto;
  reference: string;
}

export interface AtmWithdrawalResponse {
  transactionId: string;
  networkId: string;
  terminalId: string;
  state: TransferState;
  pendingAction: PendingAction;
  needsManualReview: boolean;
  requestedAmount: string;
  dispensedAmount?: string | null;
  unfulfilledAmount?: string | null;
  currency: string;
  hardwareState: string;
  reasonCode?: string | null;
  adjustmentTransactionId: string;
  adjustmentIdempotencyKey: string;
  conflictingEventDetected: boolean;
  from: AccountRefDto;
  provenance: string;
}

export type TraceEventKind =
  | "STAGE"
  | "STATE_CHANGE"
  | "FAULT_INJECTED"
  | "OUTBOUND_CALL"
  | "TIME_ADVANCED";

export interface AccountRefDto {
  institutionId: string;
  accountReference: string;
}

export interface MoneyDto {
  amount: string;
  currency: string;
}

export interface CreateTransferRequest {
  from: AccountRefDto;
  to: AccountRefDto;
  money: MoneyDto;
  reference: string;
}

export interface StageEntryDto {
  stage: string;
  outcome: string;
  at: string;
  details: string | null;
}

export interface TransferResponse {
  networkId: string;
  /** The run it was sent in. A Demo payment has none: its session is the run. */
  simulationRunId?: string;
  createdAt: string;
  updatedAt: string;
  transactionId: string;
  state: TransferState;
  currentStage: string;
  reasonCode: string | null;
  emittedBy: string | null;
  pendingAction: PendingAction;
  needsManualReview: boolean;
  from: AccountRefDto;
  to: AccountRefDto;
  money: MoneyDto;
  reference: string;
  stageHistory: StageEntryDto[];
  provenance: string;
}

export type TransferSummary = Omit<TransferResponse, "stageHistory">;

export interface TransferPage {
  items: TransferSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface TransferListOptions {
  networkId?: string;
  state?: TransferState;
  institutionId?: string;
  simulationRunId?: string;
  limit?: number;
  offset?: number;
}

export type AuthorizationState =
  | "AUTHORIZED"
  | "PARTIALLY_CAPTURED"
  | "CAPTURED"
  | "VOIDED"
  | "EXPIRED";

export interface AuthorizeRequest {
  networkId: string;
  from: AccountRefDto;
  to: AccountRefDto;
  money: MoneyDto;
  /** ISO-8601 duration on the virtual clock. The API also takes `expiresAt` in its place. */
  ttl?: string;
}

/** Without an amount, the capture takes all of the remaining hold. */
export interface CaptureAuthorizationRequest {
  amount?: string;
  finalCapture?: boolean;
}

export interface AuthorizationResponse {
  authorizationId: string;
  networkId: string;
  /** The run the hold belongs to. Older servers omit it. */
  simulationRunId?: string;
  from: AccountRefDto;
  to: AccountRefDto;
  currency: string;
  state: AuthorizationState;
  authorizedAmount: string;
  capturedAmount: string;
  /** What a final capture, a void or the expiry released. */
  voidedAmount: string;
  remainingHold: string;
  expiresAt: string;
  captureTransferIds: string[];
  provenance: string;
  /** Only in the answer to a capture: the transfer it made, whatever became of it. */
  captureTransferId?: string;
  captureTransferState?: "COMPLETED" | "REJECTED" | "UNKNOWN";
}

export interface TraceEventDto {
  at: string;
  virtualAt?: string;
  kind: TraceEventKind;
  stage?: string;
  target?: string;
  request?: unknown;
  response?: unknown;
  durationMs?: number;
  faultId?: string;
  fromState?: TransferState;
  toState?: TransferState;
}

export interface TraceResponse {
  transactionId: string;
  events: TraceEventDto[];
}

export interface ErrorResponse {
  code: string;
  message: string;
  stage?: string | null;
  emittedBy?: string | null;
  traceId?: string | null;
}

export interface FaultRuleDto {
  faultId?: string;
  target: string;
  type: FaultType;
  stage?: FaultStage | null;
  behavior?: FaultBehavior | null;
  delayMs?: number;
  probability?: number;
  times?: number;
  seed?: number;
}

export interface Institution {
  id: string;
  name: string;
  type: InstitutionType;
  baseUrl: string;
  capabilities: Capability[];
  status: InstitutionStatus;
  provenance: string;
}

export interface RegisterInstitutionRequest {
  id: string;
  name: string;
  type: InstitutionType;
  baseUrl: string;
  capabilities: Capability[];
}

export interface CreateNetworkRequest {
  id: string;
  name: string;
  currencies: string[];
}

export interface Scheme {
  id: string;
  workflow: string;
}

export interface Network {
  id: string;
  name: string;
  currencies: string[];
  memberIds: string[];
  scheme: Scheme;
  provenance: string;
}

export interface NetworkDirectory {
  networkId: string;
  name: string;
  currencies: string[];
  participants: Institution[];
}

export interface VirtualClockState {
  virtualNow: string;
  baseline: string;
  pendingEvents: number;
  controlEnabled: boolean;
}

export type SimulationLifecycleStatus = "ACTIVE" | "RESTORE_PENDING" | "FAILED_RESTORE";

/** The part of the status that says which run is active. */
export interface SimulationStatus {
  activeRunId: string;
  /** Changes when the server restarts, which ends every snapshot taken before. */
  bootId?: string;
  lifecycleStatus: SimulationLifecycleStatus;
  /** Whether the simulation takes no new work, because a snapshot, a restore or a reset waits for it. */
  draining: boolean;
  /** What this server process holds. An older finsim-api does not say it. */
  snapshots?: { retained: number; limit: number; oldestCreatedAt: string | null };
}

export interface SimulationSnapshot {
  snapshotId: string;
  name: string;
  sourceRunId: string;
  bootId: string;
  virtualTimestamp: string;
  /** Whether the server process that answered can restore it. */
  restorable: boolean;
}

/** The answer to a reset or a restore, which each start a new run. */
export interface SimulationTransition {
  simulationRunId: string;
  lifecycleStatus: SimulationLifecycleStatus;
}

/** Exactly one of the two, as the API requires. */
export type AdvanceClockRequest =
  | { advanceBy: string; advanceTo?: never }
  | { advanceTo: string; advanceBy?: never };

export interface AdvanceClockResponse {
  previousVirtualTime: string;
  virtualNow: string;
  drainedEvents: number;
}

export type ConnectionMode = "demo" | "live";

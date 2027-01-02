/**
 * Checks that a successful answer holds the parts of the document in `types.ts` that the Cockpit
 * reads. Enum values stay unchecked: a value added by a newer finsim-api is not a protocol error.
 */
export type ResponseShape = (value: unknown) => boolean;

const text: ResponseShape = (value) => typeof value === "string";
const filledText: ResponseShape = (value) => typeof value === "string" && value.trim() !== "";
const count: ResponseShape = (value) => typeof value === "number";
const flag: ResponseShape = (value) => typeof value === "boolean";

export const listOf =
  (item: ResponseShape): ResponseShape =>
  (value) =>
    Array.isArray(value) && value.every(item);

const documentWith =
  (fields: Record<string, ResponseShape>): ResponseShape =>
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Object.entries(fields).every(([name, check]) =>
      check((value as Record<string, unknown>)[name]),
    );

const account = documentWith({ institutionId: text, accountReference: text });

const transferSummaryFields = {
  transactionId: text,
  networkId: filledText, // the Cockpit switches to this network
  state: text,
  from: account,
  to: account,
  money: documentWith({ amount: text, currency: text }),
  reference: text,
};

export const transferShape = documentWith({
  ...transferSummaryFields,
  stageHistory: listOf(documentWith({ stage: text, outcome: text, at: text })),
});

/** An answer for another transfer says nothing about this one. */
export const transferOf =
  (transactionId: string): ResponseShape =>
  (value) =>
    transferShape(value) && (value as { transactionId: string }).transactionId === transactionId;

export const transferPageShape = documentWith({
  items: listOf(documentWith(transferSummaryFields)),
  total: count,
  limit: count,
  offset: count,
});

export const traceShape = documentWith({
  transactionId: text,
  events: listOf(documentWith({ at: text, kind: text })),
});

export const authorizationShape = documentWith({
  authorizationId: filledText,
  networkId: filledText,
  from: account,
  to: account,
  currency: text,
  state: text,
  authorizedAmount: text,
  capturedAmount: text,
  voidedAmount: text,
  remainingHold: text,
  expiresAt: text,
  captureTransferIds: listOf(text),
});

/** The Cockpit follows the transfer of a capture, so its answer has to name it. */
export const captureShape: ResponseShape = (value) =>
  authorizationShape(value) &&
  documentWith({ captureTransferId: filledText, captureTransferState: text })(value);

export const institutionShape = documentWith({
  id: text,
  name: text,
  type: text,
  baseUrl: text,
  capabilities: listOf(text),
  status: text,
});

export const networkShape = documentWith({
  id: text,
  name: text,
  currencies: listOf(text),
  memberIds: listOf(text),
});

export const directoryShape = documentWith({
  networkId: text,
  name: text,
  currencies: listOf(text),
  participants: listOf(institutionShape),
});

export const faultShape = documentWith({ faultId: text, target: text, type: text });

export const clockShape = documentWith({
  virtualNow: text,
  baseline: text,
  pendingEvents: count,
  controlEnabled: flag,
});

export const clockAdvanceShape = documentWith({
  previousVirtualTime: text,
  virtualNow: text,
  drainedEvents: count,
});

export const snapshotShape = documentWith({
  snapshotId: filledText,
  name: text,
  bootId: text,
  virtualTimestamp: text,
  restorable: flag,
});

export const transitionShape = documentWith({ simulationRunId: filledText, lifecycleStatus: text });

const retentionShape = documentWith({ retained: count, limit: count });

export const simulationStatusShape = documentWith({
  activeRunId: filledText,
  lifecycleStatus: text,
  draining: flag,
  snapshots: (value) => value === undefined || retentionShape(value),
});

export const atmWithdrawalShape = documentWith({
  transactionId: filledText,
  networkId: filledText,
  terminalId: text,
  state: text,
  pendingAction: text,
  needsManualReview: flag,
  requestedAmount: text,
  currency: text,
  hardwareState: text,
  adjustmentTransactionId: text,
  adjustmentIdempotencyKey: text,
  conflictingEventDetected: flag,
  from: account,
  provenance: text,
});

export interface ExpectedAtmContext {
  networkId?: string;
  terminalId?: string;
}

/** Validates an ATM withdrawal reply matches the requested transaction, network, and terminal. */
export const atmWithdrawalOf =
  (transactionId: string, expected?: ExpectedAtmContext): ResponseShape =>
  (value) => {
    if (!atmWithdrawalShape(value)) return false;
    const record = value as { transactionId: string; networkId: string; terminalId: string };
    if (record.transactionId !== transactionId) return false;
    if (expected?.networkId && record.networkId !== expected.networkId) return false;
    if (expected?.terminalId && record.terminalId !== expected.terminalId) return false;
    return true;
  };

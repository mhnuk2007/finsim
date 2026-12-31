import type { AuthorizationResponse, AuthorizationState, TransferState } from "@/api/types";
import type { DemoLedgerView } from "@/mocks/demoEngine";

/** One line of a hold's timeline. The API keeps no history of a hold, so the Cockpit does. */
export interface CardStep {
  kind: "AUTHORIZED" | "CAPTURE" | "VOIDED" | "EXPIRED";
  /** Missing for a step that only its result showed, such as a capture whose answer was lost. */
  virtualAt?: string;
  amount?: string;
  transferId?: string;
  outcome?: TransferState;
  /** Whether the step is the outcome of a capture that had been UNKNOWN. */
  resolved?: boolean;
  /** The cardholder's balances after the step. Demo Mode only. */
  ledger?: DemoLedgerView | null;
}

export interface CardHold {
  id: string;
  steps: CardStep[];
}

/** The holds made in this tab. It outlives the view, which goes when another one is opened. */
export interface CardSession {
  holds: CardHold[];
  shownId: string | null;
  /** The last request that failed. The same request again gets its key, so that it counts once. */
  failed: { request: string; key: string } | null;
}

export const NO_CARDS: CardSession = { holds: [], shownId: null, failed: null };

export const isOpen = (state: AuthorizationState) =>
  state === "AUTHORIZED" || state === "PARTIALLY_CAPTURED";

/** The transfer of a capture that is not settled, which blocks the hold. It is always the last step. */
export function unsettledCapture(steps: CardStep[]): string | undefined {
  const last = steps[steps.length - 1];
  return last?.outcome === "UNKNOWN" ? last.transferId : undefined;
}

export interface SettledCapture {
  transactionId: string;
  state: TransferState;
  virtualAt?: string;
}

/**
 * Adds what has happened to a hold since its last step without a request of this view: a capture
 * settled by Resolve, the expiry, or a change whose answer was lost. Returns the same steps if nothing has.
 */
export function withObserved(
  steps: CardStep[],
  authorization: AuthorizationResponse,
  capture: SettledCapture | undefined,
  readLedger: () => DemoLedgerView | null | undefined,
): CardStep[] {
  const added: CardStep[] = [];
  const unsettled = unsettledCapture(steps);
  if (unsettled) {
    const isSettled = capture?.state === "COMPLETED" || capture?.state === "REJECTED";
    if (capture?.transactionId !== unsettled || !isSettled) return steps;
    added.push({
      kind: "CAPTURE",
      amount: steps[steps.length - 1].amount,
      transferId: unsettled,
      outcome: capture.state,
      resolved: true,
      virtualAt: capture.virtualAt,
    });
  }
  const known = new Set([...steps, ...added].map((step) => step.transferId));
  for (const transferId of authorization.captureTransferIds) {
    if (!known.has(transferId)) added.push({ kind: "CAPTURE", transferId, outcome: "COMPLETED" });
  }
  const { state, voidedAmount, expiresAt } = authorization;
  if ((state === "VOIDED" || state === "EXPIRED") && !steps.some(({ kind }) => kind === state)) {
    const settledAt = added[0]?.resolved ? added[0].virtualAt : undefined;
    // An expiry that was due during a capture takes effect once the capture is settled.
    const waited = settledAt !== undefined && Date.parse(settledAt) > Date.parse(expiresAt);
    added.push({
      kind: state,
      amount: voidedAmount,
      virtualAt: state === "VOIDED" ? undefined : waited ? settledAt : expiresAt,
    });
  }
  if (added.length === 0) return steps;
  added[added.length - 1].ledger = readLedger();
  return [...steps, ...added];
}

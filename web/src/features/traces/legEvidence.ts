import type { TraceEventDto, TransferResponse } from "@/api/types";

/** What a bank said about a leg. `SILENT`: no answer that says anything, so the call proves nothing. */
export type LegReply = "COMPLETED" | "ACCEPTED" | "REJECTED" | "NOT_FOUND" | "SILENT";

export interface LegEvidence {
  /** What is known. A completed or refused leg stays so, whatever a later call says. */
  known: LegReply;
  reasonCode: string | null;
  /** What the last call said. */
  last: LegReply;
  /** Whether FinSim sent the leg before the transfer became UNKNOWN. */
  sentBefore: boolean;
  /** Whether FinSim sent it after that, so in a resolution. */
  sentAfter: boolean;
}

export type LegName = "debit" | "credit" | "reversal";
export type TransferEvidence = Partial<Record<LegName, LegEvidence>>;

const REPLIES = ["COMPLETED", "ACCEPTED", "REJECTED"] as const;

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** The leg of a call. The Demo engine names it in `leg` or in the path of a status query, the server in `direction` or `leg`. */
function legOf(request: Record<string, unknown>, transactionId: string): { leg: LegName; query: boolean } | null {
  const url = typeof request.path === "string" ? new URL(request.path, "http://participant") : null;
  const id = url ? url.pathname.split("/").at(-1) : request.transactionId;
  const direction = url ? url.searchParams.get("leg") : (request.leg ?? request.direction);
  const query = url !== null || request.money === undefined;
  if (id === `${transactionId}-rev`) return { leg: "reversal", query };
  if (id !== transactionId) return null;
  if (direction === "DEBIT") return { leg: "debit", query };
  return direction === "CREDIT" ? { leg: "credit", query } : null;
}

function replyOf(event: TraceEventDto, query: boolean): LegReply {
  // The server records a status query that found no leg (404 LEG_NOT_FOUND) without a response.
  if (event.response === undefined || event.response === null) return query ? "NOT_FOUND" : "SILENT";
  const response = fields(event.response);
  if (query && response.code === "LEG_NOT_FOUND") return "NOT_FOUND";
  const status = response.paymentStatus ?? response.status;
  return REPLIES.find((reply) => reply === status) ?? "SILENT";
}

/** What the banks have said about each leg of a transfer, from its trace. A leg without a call in the trace is absent. */
export function readEvidence(transactionId: string, events: TraceEventDto[]): TransferEvidence {
  const evidence: TransferEvidence = {};
  let unknown = false;
  for (const event of events) {
    if (event.kind === "STATE_CHANGE" && event.toState === "UNKNOWN") unknown = true;
    if (event.kind !== "OUTBOUND_CALL") continue;
    const call = legOf(fields(event.request), transactionId);
    if (!call) continue;
    const before = evidence[call.leg];
    const last = replyOf(event, call.query);
    const settled = before?.known === "COMPLETED" || before?.known === "REJECTED";
    const { reasonCode } = fields(event.response);
    evidence[call.leg] = {
      known: settled ? before.known : last,
      reasonCode: settled ? before.reasonCode : typeof reasonCode === "string" ? reasonCode : null,
      last,
      sentBefore: (before?.sentBefore ?? false) || (!unknown && !call.query),
      sentAfter: (before?.sentAfter ?? false) || (unknown && !call.query),
    };
  }
  return evidence;
}

export interface Explanation {
  /** What is known and what is missing. */
  summary: string;
  /** What happens next, or what happened. */
  detail: string;
  /** The part of the UNKNOWN page of the website that says why. */
  anchor: string;
}

const NO_NEW_KEY = "Resolve uses this transfer. A new key would start a second payment.";

/** What to say of a transfer whose outcome is not known. A balance is never told from a call without an answer. */
export function explainUnknown(transfer: TransferResponse, evidence: TransferEvidence): Explanation {
  const source = transfer.from.institutionId;
  const destination = transfer.to.institutionId;
  const { debit, credit, reversal } = evidence;

  if (transfer.needsManualReview && transfer.pendingAction !== "REVERSE_DEBIT") {
    return {
      summary: "This transfer needs a manual review.",
      detail: "The answers of the participants do not settle it. Keep the transaction ID and the trace.",
      anchor: "decision-table",
    };
  }
  if (transfer.needsManualReview) {
    return {
      summary: "Recipient refused the credit, and the sender's bank refused the refund.",
      detail: `The sender is still debited. Keep the transaction ID and the trace for a manual review at ${source}.`,
      anchor: "reversals",
    };
  }
  if (transfer.pendingAction === "REVERSE_DEBIT") {
    return {
      summary: "Recipient refused the credit. The refund to the sender is not confirmed.",
      detail:
        reversal?.known === "ACCEPTED"
          ? `${source} is still processing the refund. Resolve asks it again.`
          : `Resolve asks ${source} for the refund, and sends it again with the same key if ${source} has none.`,
      anchor: "reversals",
    };
  }
  // The pending actions of a cash withdrawal have rules of their own, which these are not.
  const isCreditDue = transfer.pendingAction === "RETRY_CREDIT" || transfer.pendingAction === "NONE";
  if (isCreditDue && debit?.known === "COMPLETED") {
    if (credit?.known === "ACCEPTED") {
      return {
        summary: "Sender debited. The recipient's bank is still processing the credit.",
        detail: `Resolve asks ${destination} again. ${NO_NEW_KEY}`,
        anchor: "pending-credit",
      };
    }
    return {
      summary: "Sender debited. Recipient confirmation missing.",
      detail: `Resolve asks ${destination} for the credit, and sends it once with its first key if ${destination} has none. ${NO_NEW_KEY}`,
      anchor: debit?.last === "SILENT" || credit?.last === "SILENT" ? "timeout" : "decision-table",
    };
  }
  if (transfer.pendingAction === "NONE" && debit) {
    return {
      summary:
        debit.known === "ACCEPTED"
          ? "The sender's bank is still processing the debit."
          : "Check whether the sender was debited.",
      detail: `Resolve asks ${source}. The credit was not sent. ${NO_NEW_KEY}`,
      anchor: debit.known === "ACCEPTED" ? "timeout" : "decision-table",
    };
  }
  return {
    summary: "It is not known how far this transfer got.",
    detail: `Resolve asks the participants. ${NO_NEW_KEY}`,
    anchor: "decision-table",
  };
}

/** How a transfer left UNKNOWN; null when the trace does not say. */
export function explainResolution(transfer: TransferResponse, evidence: TransferEvidence): Explanation | null {
  const source = transfer.from.institutionId;
  const destination = transfer.to.institutionId;
  const { debit, credit, reversal } = evidence;
  const because = (leg: LegEvidence) => (leg.reasonCode ? ` (${leg.reasonCode})` : "");

  if (transfer.state === "COMPLETED" && credit?.known === "COMPLETED") {
    return credit.sentAfter
      ? {
          summary: `${destination} had no credit, so FinSim sent it${credit.sentBefore ? " again with its first key" : ""}.`,
          detail: `${source} confirmed the debit, and ${destination} then confirmed the credit.`,
          anchor: "missing-credit",
        }
      : {
          summary: `${destination} confirmed the credit when it was asked again.`,
          detail: `${source} confirmed the debit. Nothing was sent again.`,
          anchor: "confirmed-credit",
        };
  }
  if (transfer.state !== "REJECTED") return null;
  if (reversal?.known === "COMPLETED") {
    return {
      summary: `${destination} refused the credit${credit ? because(credit) : ""}, so the debit was reversed.`,
      detail: `${source} confirmed the refund to the sender.`,
      anchor: "rejected-credit",
    };
  }
  if (debit?.known === "REJECTED") {
    return {
      summary: `${source} answered that it had refused the debit${because(debit)}.`,
      detail: "Nothing was applied, and the credit was not sent.",
      anchor: "rejected-debit",
    };
  }
  if (debit?.known === "NOT_FOUND") {
    return {
      summary: `${source} has no debit for this transfer.`,
      detail: "Nothing was applied, and the credit was not sent.",
      anchor: "missing-debit",
    };
  }
  return null;
}

/** Whether the credit was certainly not sent: FinSim sends it only after a confirmed debit. */
export function isCreditUnsent(transfer: TransferResponse, { debit, credit }: TransferEvidence): boolean {
  return !credit && transfer.pendingAction === "NONE" && debit !== undefined && debit.known !== "COMPLETED";
}

/** One line for a leg with a call in the trace: what is known, then the last call when that one had no answer. */
export function describeLeg(leg: LegEvidence | undefined, bank: string): string {
  if (!leg) return "No call in the trace";
  const known = {
    COMPLETED: `Confirmed by ${bank}`,
    ACCEPTED: `${bank} is still processing it`,
    REJECTED: `Refused by ${bank}${leg.reasonCode ? ` (${leg.reasonCode})` : ""}`,
    NOT_FOUND: `${bank} has no record of it`,
    SILENT: `Not known: no usable answer from ${bank}`,
  }[leg.known];
  return leg.last === "SILENT" && leg.known !== "SILENT" ? `${known}. The last check had no usable answer` : known;
}

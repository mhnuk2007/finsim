// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateTransferRequest, FaultRuleDto, TraceEventDto, TransferResponse } from "@/api/types";
import {
  demoEngine,
  resetDemoEngine,
  setDemoPaymentPostOverride,
  setDemoStatusQueryOverride,
} from "@/mocks/demoEngine";
import { renderWithProviders } from "@/test/renderWithProviders";
import decisionTable from "../../../../site/src/app/docs/unknown-reconciliation/page.tsx?raw";
import sharedFixture from "../../../../contract/fixtures/adr0001-unknown-recovery-cases.json";
import { TracesView } from "./TracesView";
import { UnknownEvidence } from "./UnknownEvidence";
import { resolveMutationKey } from "./useResolving";

const { api } = vi.hoisted(() => ({
  api: { getTrace: vi.fn(), listTransfers: vi.fn(), getTransfer: vi.fn(), resolveTransfer: vi.fn() },
}));

vi.mock("@/api/client", () => ({ createFinSimApi: () => api, getStoredOperatorToken: () => null }));

beforeEach(() => resetDemoEngine());
afterEach(() => cleanup());

function send(fault: FaultRuleDto | null, to = "ACC-2", amount = "100.00"): TransferResponse {
  if (fault) demoEngine.addFault(fault);
  const request: CreateTransferRequest = {
    from: { institutionId: "bank-a", accountReference: "ACC-1" },
    to: { institutionId: "bank-b", accountReference: to },
    money: { amount, currency: "USD" },
    reference: "EVIDENCE",
  };
  return demoEngine.createTransfer("sandbox", "key-evidence", request);
}

/** What the panel says of a transfer: its text, the text of each leg and the row it links to. */
function panel(transfer: TransferResponse, events = demoEngine.getTrace(transfer.transactionId).events) {
  cleanup();
  render(<UnknownEvidence mode="demo" transfer={transfer} events={events} />);
  const region = screen.queryByRole("region");
  if (!region) return null;
  const legs = Object.fromEntries(
    within(region)
      .getAllByRole("term")
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
  );
  const row = new URL(within(region).getByRole<HTMLAnchorElement>("link").href).hash;
  expect(decisionTable).toContain(`id="${row.slice(1)}"`);
  return { name: region.getAttribute("aria-label"), text: region.textContent, legs, row };
}

const UNCERTAIN = "What is known of this transfer";
const RESOLVED = "How UNKNOWN was resolved";
const DEBIT_CHECK = "Check whether the sender was debited.";
const CREDIT_MISSING = "Sender debited. Recipient confirmation missing.";

describe("the shared recovery cases", () => {
  const EXPECTED: Record<string, { before: string; legs: object; after: string; balances: string; row: string }> = {
    debit_before_processing: {
      before: DEBIT_CHECK,
      legs: { Debit: "Not known: no usable answer from bank-a", Credit: "Not sent" },
      after: "bank-a has no debit for this transfer.",
      balances: "Balances now: bank-a:ACC-1 USD 1,000.00, bank-b:ACC-2 USD 500.00",
      row: "#missing-debit",
    },
    debit_response_lost_after_processing: {
      before: DEBIT_CHECK,
      legs: { Debit: "Not known: no usable answer from bank-a", Credit: "Not sent" },
      after: "bank-b had no credit, so FinSim sent it.",
      balances: "Balances now: bank-a:ACC-1 USD 900.00, bank-b:ACC-2 USD 600.00",
      row: "#missing-credit",
    },
    credit_before_processing: {
      before: CREDIT_MISSING,
      legs: { Debit: "Confirmed by bank-a", Credit: "Not known: no usable answer from bank-b" },
      after: "bank-b had no credit, so FinSim sent it again with its first key.",
      balances: "Balances now: bank-a:ACC-1 USD 900.00, bank-b:ACC-2 USD 600.00",
      row: "#missing-credit",
    },
    credit_response_lost_after_processing: {
      before: CREDIT_MISSING,
      legs: { Debit: "Confirmed by bank-a", Credit: "Not known: no usable answer from bank-b" },
      after: "bank-b confirmed the credit when it was asked again.",
      balances: "Balances now: bank-a:ACC-1 USD 900.00, bank-b:ACC-2 USD 600.00",
      row: "#confirmed-credit",
    },
  };

  it.each(sharedFixture.cases)("$id: tells the evidence before and after Resolve", ({ id, fault }) => {
    const { before, legs, after, balances, row } = EXPECTED[id];
    const transfer = send(fault as FaultRuleDto);

    const uncertain = panel(transfer);
    expect(uncertain).toMatchObject({ name: UNCERTAIN, legs });
    expect(uncertain?.text).toContain(before);
    // What the Demo did behind the lost reply is no evidence, so no balance is told.
    expect(uncertain?.text).not.toMatch(/USD|balance/i);

    const resolved = panel(demoEngine.resolveTransfer(transfer.transactionId));
    expect(resolved).toMatchObject({ name: RESOLVED, row });
    expect(resolved?.text).toContain(after);
    expect(resolved?.text).toContain(balances);
  });
});

const LOST_DEBIT: FaultRuleDto = {
  target: "bank-a", type: "TIMEOUT", stage: "DEBIT", behavior: "RESPONSE_LOST_AFTER_PROCESSING", times: 1,
};
const LOST_CREDIT: FaultRuleDto = { ...LOST_DEBIT, target: "bank-b", stage: "CREDIT" };
const LOST_REVERSAL: FaultRuleDto = { ...LOST_DEBIT, stage: "REVERSAL" };

describe("answers that settle nothing", () => {
  it("keeps the transfer uncertain when the second check has no answer either", () => {
    const { transactionId } = send(LOST_DEBIT);
    setDemoStatusQueryOverride("bank-a", transactionId, "DEBIT", { kind: "UNAVAILABLE", once: true });
    const still = panel(demoEngine.resolveTransfer(transactionId));
    expect(still).toMatchObject({
      name: UNCERTAIN,
      legs: { Debit: "Not known: no usable answer from bank-a", Credit: "Not sent" },
    });
    expect(still?.text).toContain(DEBIT_CHECK);
  });

  it("keeps a confirmed debit confirmed when a later check of it has no answer", () => {
    const { transactionId } = send(LOST_CREDIT);
    setDemoStatusQueryOverride("bank-a", transactionId, "DEBIT", { kind: "UNAVAILABLE", once: true });
    const still = panel(demoEngine.resolveTransfer(transactionId));
    expect(still?.legs.Debit).toBe("Confirmed by bank-a. The last check had no usable answer");
    expect(still?.text).toContain(CREDIT_MISSING);
    expect(still?.row).toBe("#timeout");
  });

  it("says that the bank is still processing a credit it accepted", () => {
    const { transactionId } = send(LOST_CREDIT);
    setDemoStatusQueryOverride("bank-b", transactionId, "CREDIT", { kind: "ACCEPTED", once: true });
    const still = panel(demoEngine.resolveTransfer(transactionId));
    expect(still).toMatchObject({
      name: UNCERTAIN,
      legs: { Debit: "Confirmed by bank-a", Credit: "bank-b is still processing it" },
      row: "#pending-credit",
    });
  });

  it("promises nothing about a leg while the trace is not there", () => {
    const transfer = send(LOST_DEBIT);
    render(<UnknownEvidence mode="demo" transfer={transfer} events={undefined} />);
    expect(screen.getByRole("region", { name: UNCERTAIN })).toHaveTextContent("It is not known how far this transfer got.");
    expect(screen.queryByRole("term")).not.toBeInTheDocument();
  });
});

describe("refusals and reversals", () => {
  it("names the reason of a debit that was refused behind a lost reply", () => {
    const { transactionId } = send(LOST_DEBIT, "ACC-2", "5000.00");
    const resolved = panel(demoEngine.resolveTransfer(transactionId));
    expect(resolved).toMatchObject({
      name: RESOLVED,
      legs: { Debit: "Refused by bank-a (AM04)", Credit: "Not sent" },
      row: "#rejected-debit",
    });
  });

  it("names the refund of a credit that was refused behind a lost reply", () => {
    const { transactionId } = send(LOST_CREDIT, "ACC-CLOSED");
    const resolved = panel(demoEngine.resolveTransfer(transactionId));
    expect(resolved).toMatchObject({
      name: RESOLVED,
      legs: { Debit: "Confirmed by bank-a", Credit: "Refused by bank-b (AC04)", Refund: "Confirmed by bank-a" },
      row: "#rejected-credit",
    });
    expect(resolved?.text).toContain("bank-a:ACC-1 USD 1,000.00, bank-b:ACC-CLOSED USD 0.00");
  });

  it("tells a pending refund, then the refund that a check finds", () => {
    const transfer = send(LOST_REVERSAL, "ACC-CLOSED");
    const pending = panel(transfer);
    expect(pending).toMatchObject({
      name: UNCERTAIN,
      legs: {
        Debit: "Confirmed by bank-a",
        Credit: "Refused by bank-b (AC04)",
        Refund: "Not known: no usable answer from bank-a",
      },
      row: "#reversals",
    });
    expect(pending?.text).toContain("The refund to the sender is not confirmed.");

    const resolved = panel(demoEngine.resolveTransfer(transfer.transactionId));
    expect(resolved).toMatchObject({ name: RESOLVED, legs: { Refund: "Confirmed by bank-a" }, row: "#rejected-credit" });
    expect(resolved?.text).toContain("bank-b refused the credit (AC04), so the debit was reversed.");
    expect(resolved?.text).toContain("bank-a:ACC-1 USD 1,000.00");
  });

  it("asks for a manual review once the refund is refused", () => {
    const { transactionId } = send({ ...LOST_REVERSAL, behavior: "BEFORE_PROCESSING" }, "ACC-CLOSED");
    setDemoPaymentPostOverride("bank-a", `${transactionId}-rev`, "CREDIT", { kind: "REJECTED", reasonCode: "BE04" });
    const refused = panel(demoEngine.resolveTransfer(transactionId));
    expect(refused).toMatchObject({ name: UNCERTAIN, legs: { Refund: "Refused by bank-a (BE04)" }, row: "#reversals" });
    expect(refused?.text).toContain("The sender is still debited.");
  });

  it("says nothing of a transfer that was never UNKNOWN", () => {
    expect(panel(send(null))).toBeNull();
    resetDemoEngine();
    expect(panel(send(null, "ACC-CLOSED"))).toBeNull();
  });
});

describe("a trace of the Live API", () => {
  // The forms that TransferOrchestrator records: a sent leg has `direction` and `money`, a status query `leg`.
  const at = "2026-01-01T00:00:00Z";
  const call = (target: string, request: object, response: unknown): TraceEventDto => ({
    at, kind: "OUTBOUND_CALL", target, request: { transactionId: "tx", ...request }, response,
  });
  const sent = (direction: string) => ({ direction, money: { amount: "100.00", currency: "USD" } });
  const toUnknown: TraceEventDto = { at, kind: "STATE_CHANGE", fromState: "IN_PROGRESS", toState: "UNKNOWN" };
  const lostCredit = [
    call("bank-a", sent("DEBIT"), { status: "COMPLETED" }),
    call("bank-b", sent("CREDIT"), { status: "TIMED_OUT", errorMessage: "Read timed out" }),
    toUnknown,
  ];
  const transfer: TransferResponse = {
    transactionId: "tx",
    networkId: "sandbox",
    createdAt: at,
    updatedAt: at,
    state: "UNKNOWN",
    currentStage: "query_credit",
    reasonCode: null,
    emittedBy: null,
    pendingAction: "RETRY_CREDIT",
    needsManualReview: false,
    from: { institutionId: "bank-a", accountReference: "ACC-1" },
    to: { institutionId: "bank-b", accountReference: "ACC-2" },
    money: { amount: "100.00", currency: "USD" },
    reference: "LIVE",
    stageHistory: [],
    provenance: "SYNTHETIC",
  };

  it("reads a query without a response as no such leg, and one with an error as no answer", () => {
    const query = (response: unknown) =>
      panel(transfer, [...lostCredit, call("bank-b", { leg: "CREDIT" }, response)])?.legs.Credit;
    expect(query(null)).toBe("bank-b has no record of it");
    expect(query({ error: "Connection refused" })).toBe("Not known: no usable answer from bank-b");
    expect(query({ status: "ACCEPTED" })).toBe("bank-b is still processing it");
  });

  it("does not say that a leg was not sent, or that the sender was debited, when the trace is empty", () => {
    for (const pendingAction of ["NONE", "RETRY_CREDIT"] as const) {
      const empty = panel({ ...transfer, pendingAction }, []);
      expect(empty?.legs).toEqual({ Debit: "No call in the trace", Credit: "No call in the trace" });
      expect(empty?.text).toContain("It is not known how far this transfer got.");
    }
    // A debit that is confirmed comes before a credit, which the trace can lack.
    const debited = panel(transfer, [lostCredit[0], toUnknown]);
    expect(debited?.legs).toEqual({ Debit: "Confirmed by bank-a", Credit: "No call in the trace" });
    expect(debited?.text).toContain(CREDIT_MISSING);
  });

  it.each([
    ["QUERY_DISPENSE", true, "This transfer needs a manual review."],
    ["COMPENSATE_UNFULFILLED", true, "This transfer needs a manual review."],
    ["QUERY_DISPENSE", false, "It is not known how far this transfer got."],
    ["COMPENSATE_UNFULFILLED", false, "It is not known how far this transfer got."],
  ] as const)("tells no transfer rule for a cash withdrawal (%s, manual review: %s)", (pendingAction, needsManualReview, summary) => {
    const atm = panel({ ...transfer, pendingAction, needsManualReview }, [lostCredit[0], toUnknown]);
    expect(atm?.text).toContain(summary);
    expect(atm?.text).not.toMatch(/refused|refund|Recipient|credit was not sent/);
  });

  it("tells a confirmed outcome without a reason for the first missing one", () => {
    const resolved: TraceEventDto = { at, kind: "STATE_CHANGE", fromState: "UNKNOWN", toState: "COMPLETED" };
    const accepted = panel({ ...transfer, state: "COMPLETED", pendingAction: "NONE" }, [
      lostCredit[0],
      call("bank-b", sent("CREDIT"), { status: "ACCEPTED" }),
      toUnknown,
      call("bank-b", { leg: "CREDIT" }, { status: "COMPLETED" }),
      resolved,
    ]);
    expect(accepted?.text).toContain("bank-b confirmed the credit when it was asked again.");
    const refused = panel({ ...transfer, state: "REJECTED", pendingAction: "NONE" }, [
      call("bank-a", sent("DEBIT"), { status: "TIMED_OUT" }),
      toUnknown,
      call("bank-a", { leg: "DEBIT" }, { status: "REJECTED", reasonCode: "AM04" }),
      { ...resolved, toState: "REJECTED" },
    ]);
    expect(refused?.text).toContain("bank-a answered that it had refused the debit (AM04).");
    for (const said of [accepted, refused]) expect(said?.text).not.toMatch(/reply|lost/);
  });

  it("tells a credit sent again, without the balances that the API does not give", () => {
    render(
      <UnknownEvidence
        mode="live"
        transfer={{ ...transfer, state: "COMPLETED", pendingAction: "NONE" }}
        events={[
          ...lostCredit,
          call("bank-a", { leg: "DEBIT" }, { status: "COMPLETED" }),
          call("bank-b", { leg: "CREDIT" }, null),
          call("bank-b", sent("CREDIT"), { status: "COMPLETED" }),
          { at, kind: "STATE_CHANGE", fromState: "UNKNOWN", toState: "COMPLETED" },
        ]}
      />,
    );
    const region = screen.getByRole("region", { name: RESOLVED });
    expect(region).toHaveTextContent("bank-b had no credit, so FinSim sent it again with its first key.");
    expect(region).not.toHaveTextContent("Balances now");
  });

  it("does not start a second Resolve while another view runs one", async () => {
    api.listTransfers.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    api.getTrace.mockResolvedValue({ transactionId: "tx", events: lostCredit });
    let finish!: (result: TransferResponse) => void;
    api.resolveTransfer.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    function Views() {
      const [selected, setSelected] = useState(transfer);
      const [visit, setVisit] = useState(1);
      return (
        <>
          <button type="button" onClick={() => setVisit(visit + 1)}>Leave and come back</button>
          <TracesView
            key={visit} mode="live" networkId="sandbox" selected={selected}
            onSelect={setSelected} onUpdate={setSelected}
          />
        </>
      );
    }
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders(<Views />);
    await user.click(screen.getByRole("button", { name: "Resolve Transfer" }));
    await user.click(screen.getByRole("button", { name: "Leave and come back" }));

    expect(screen.getByRole("button", { name: "Resolving..." })).toBeDisabled();
    const key = resolveMutationKey({ mode: "live", apiBaseUrl: "", networkId: "sandbox", scopeEpoch: 0 });
    expect(queryClient.isMutating({ mutationKey: key })).toBe(1);
    await act(async () => finish(transfer));
    await waitFor(() => expect(screen.getByRole("button", { name: "Resolve Transfer" })).toBeEnabled());
    expect(api.resolveTransfer).toHaveBeenCalledOnce();
  });
});

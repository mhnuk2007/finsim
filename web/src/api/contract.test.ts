import ts from "typescript";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
// Bodies the Spring application sent, kept by ResponseContractTests in finsim-api.
import responses from "../../../contract/fixtures/api-responses.json";
import contract from "../../../contract/finsim-v1.openapi.yaml?raw";
import types from "./types.ts?raw";

const { schemas } = parse(contract).components;

const SUCCESS_TYPES: Record<string, string> = {
  createTransfer: "TransferResponse",
  getTransfer: "TransferResponse",
  listTransfers: "TransferPage",
  getTrace: "TraceResponse",
  getNetworkDirectory: "NetworkDirectory",
  addFault: "FaultRuleDto",
  listFaults: "FaultRuleDto[]",
};

const FILE = "contract-values.ts";
const options: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2022,
  types: [],
};
const host = ts.createCompilerHost(options);
const readLibrary = host.getSourceFile;
const libraries = new Map<string, ts.SourceFile | undefined>();

/** Compiles each value as a literal of its type, with no assertion that could hide a difference. */
function compile(values: { type: string; value: unknown }[]): string[] {
  const literals = values.map(
    ({ type, value }, i) => `export const v${i}: ${type} = ${JSON.stringify(value)};`,
  );
  const source = ts.createSourceFile(FILE, [types, ...literals].join("\n"), ts.ScriptTarget.ES2022);
  host.getSourceFile = (name, target) => {
    if (name === FILE) return source;
    if (!libraries.has(name)) libraries.set(name, readLibrary(name, target));
    return libraries.get(name);
  };
  return ts
    .getPreEmitDiagnostics(ts.createProgram([FILE], options, host))
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("types.ts and the shared contract", () => {
  it.each([
    ["TransferState", schemas.TransferState],
    ["PendingAction", schemas.Transfer.properties.pendingAction],
    ["AuthorizationState", schemas.Authorization.properties.state],
    ["TraceEventKind", schemas.TraceEvent.properties.kind],
    ["FaultType", schemas.FaultRule.properties.type],
    ["FaultStage", schemas.FaultRule.properties.stage],
    ["FaultBehavior", schemas.FaultRule.properties.behavior],
    ["InstitutionType", schemas.InstitutionType],
    ["InstitutionStatus", schemas.InstitutionStatus],
    ["Capability", schemas.Capability],
    ["AtmDispenseStatus", schemas.AtmDispenseStatus],
  ])("%s has exactly the values of the contract", (name, schema: { enum: string[] }) => {
    const value = Object.fromEntries(schema.enum.map((v) => [v, true]));
    expect(compile([{ type: `Record<${name}, true>`, value }])).toEqual([]);
  });

  it("mirrors ATM withdrawal request, dispense result, and response DTOs", () => {
    expect(
      compile([
        {
          type: "AtmWithdrawalRequest",
          value: {
            from: { institutionId: "bank-a", accountReference: "ACC-1" },
            terminalId: "atm-01",
            money: { amount: "200.00", currency: "USD" },
            reference: "ATM-REF",
          },
        },
        {
          type: "DispenseResult",
          value: {
            eventType: "DISPENSE_STATUS_CONFIRMED",
            terminalId: "atm-01",
            transactionId: "tx-0123456789abcdef",
            currency: "USD",
            requestedAmount: "200.00",
            dispensedAmount: "80.00",
            unfulfilledAmount: "120.00",
            status: "PARTIALLY_DISPENSED",
            reasonCode: "ATM_HARDWARE_FAULT",
            provenance: "SYNTHETIC",
          },
        },
        {
          type: "AtmWithdrawalResponse",
          value: {
            transactionId: "tx-0123456789abcdef",
            networkId: "sandbox",
            terminalId: "atm-01",
            state: "COMPLETED",
            pendingAction: "NONE",
            needsManualReview: false,
            requestedAmount: "200.00",
            dispensedAmount: "80.00",
            unfulfilledAmount: "120.00",
            currency: "USD",
            hardwareState: "PARTIALLY_DISPENSED",
            reasonCode: "ATM_HARDWARE_FAULT",
            adjustmentTransactionId: "tx-0123456789abcdef-adj",
            adjustmentIdempotencyKey: "finsim:adjustment:tx-0123456789abcdef:reversal",
            conflictingEventDetected: false,
            from: { institutionId: "bank-a", accountReference: "ACC-1" },
            provenance: "SYNTHETIC",
          },
        },
      ]),
    ).toEqual([]);
  });

  it("accepts every response the API sent as it is", () => {
    const values = responses.map(({ operation, status, body }) => ({
      type: `${status < 400 ? SUCCESS_TYPES[operation] : "ErrorResponse"}`,
      value: body,
    }));
    expect(compile(values)).toEqual([]);
  });

  it("takes exactly one of advanceBy and advanceTo in a clock command", () => {
    const type = "AdvanceClockRequest";
    const by = { advanceBy: "PT1H" };
    const to = { advanceTo: "2026-01-02T00:00:00Z" };
    expect(compile([{ type, value: by }, { type, value: to }])).toEqual([]);
    expect(compile([{ type, value: {} }])).toHaveLength(1);
    expect(compile([{ type, value: { ...by, ...to } }])).toHaveLength(1);
  });
});

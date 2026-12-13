import { describe, expect, it } from "vitest";
import { buildCockpitSearch, parseCockpitUrlState } from "@/lib/urlState";
import {
  buildTraceCliCommand,
  buildTransferCliCommand,
  formatMoney,
} from "@/lib/utils";

describe("formatMoney", () => {
  it("preserves sub-cent NUMERIC(22, 8) precision without IEEE-754 rounding", () => {
    expect(formatMoney("0.00000100", "USD")).toBe("USD 0.000001");
    expect(formatMoney("0.00000001", "USD")).toBe("USD 0.00000001");
    expect(formatMoney("12345678901234.12345678", "USD")).toBe(
      "USD 12,345,678,901,234.12345678",
    );
  });

  it("formats integers, standard decimals, negatives, and fallback strings cleanly", () => {
    expect(formatMoney("100", "USD")).toBe("USD 100.00");
    expect(formatMoney("1000.5", "EUR")).toBe("EUR 1,000.50");
    expect(formatMoney("-1000.50", "USD")).toBe("USD -1,000.50");
    expect(formatMoney("-0.00", "USD")).toBe("USD 0.00");
    expect(formatMoney("Infinity", "USD")).toBe("Infinity USD");
  });
});

describe("CLI command builders", () => {
  it("builds finsim trace command with optional --finsim flag", () => {
    expect(buildTraceCliCommand("tx-123")).toBe("finsim trace tx-123");
    expect(buildTraceCliCommand("tx-123", "http://localhost:8080/")).toBe(
      "finsim trace tx-123 --finsim http://localhost:8080",
    );
  });

  it("builds finsim transfer command with proper shell quoting", () => {
    expect(
      buildTransferCliCommand({
        networkId: "sandbox",
        fromInst: "bank-a",
        fromAcc: "ACC-1",
        toInst: "bank-b",
        toAcc: "ACC-2",
        amount: "100.00",
        currency: "USD",
        reference: "HELLO WORLD",
        idempotencyKey: "key-1",
        apiBaseUrl: "http://localhost:8080",
      }),
    ).toBe(
      "finsim transfer --network sandbox --from bank-a:ACC-1 --to bank-b:ACC-2 --amount 100.00 --currency USD --reference 'HELLO WORLD' --idempotency-key key-1 --finsim http://localhost:8080",
    );
  });
});

describe("urlState helpers", () => {
  it("parses ?tx= and ?transactionId= aliases with safe fallbacks", () => {
    expect(parseCockpitUrlState("?tab=traces&mode=live&network=fednow&tx=tx-1", "demo")).toEqual({
      tab: "traces",
      mode: "live",
      networkId: "fednow",
      txId: "tx-1",
    });

    expect(parseCockpitUrlState("?tab=invalid&transactionId=tx-alias", "demo")).toEqual({
      tab: "workbench",
      mode: "demo",
      networkId: "sandbox",
      txId: "tx-alias",
    });
  });

  it("serializes cockpit search params cleanly and removes legacy transactionId", () => {
    expect(
      buildCockpitSearch(
        {
          tab: "traces",
          mode: "live",
          networkId: "sandbox",
          txId: "tx-9",
        },
        "?transactionId=tx-old&utm=ignored",
      ),
    ).toBe("?utm=ignored&tab=traces&mode=live&network=sandbox&tx=tx-9");

    expect(
      buildCockpitSearch({
        tab: "workbench",
        mode: "demo",
        networkId: "sandbox",
        txId: null,
      }),
    ).toBe("?tab=workbench&mode=demo&network=sandbox");
  });
});

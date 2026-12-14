import { describe, expect, it } from "vitest";
import { evaluateCockpitRobotsContent } from "./robotsMeta";

describe("evaluateCockpitRobotsContent", () => {
  it("keeps canonical /cockpit/ indexable when initial search was empty and no tx is selected", () => {
    expect(
      evaluateCockpitRobotsContent("", "?tab=workbench&mode=demo&network=sandbox"),
    ).toBe("index, follow");
  });

  it("marks query-parameterized initial loads noindex, follow", () => {
    expect(
      evaluateCockpitRobotsContent("?tab=faults", "?tab=faults&mode=demo&network=sandbox"),
    ).toBe("noindex, follow");
    expect(
      evaluateCockpitRobotsContent("?mode=live", "?tab=workbench&mode=live&network=sandbox"),
    ).toBe("noindex, follow");
  });

  it("marks active transfer tx or transactionId deep links noindex, follow", () => {
    expect(
      evaluateCockpitRobotsContent("", "?tab=traces&mode=demo&network=sandbox&tx=tx-123"),
    ).toBe("noindex, follow");
    expect(
      evaluateCockpitRobotsContent("", "?transactionId=tx-legacy"),
    ).toBe("noindex, follow");
  });
});

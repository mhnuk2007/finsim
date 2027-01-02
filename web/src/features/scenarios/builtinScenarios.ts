import lostCreditYaml from "./fixtures/lost-credit-timeout-and-recovery.yaml?raw";

export interface BuiltinScenarioEntry {
  id: string;
  label: string;
  description: string;
  sourcePath: string;
  format: "yaml";
  content: string;
}

export const BUILTIN_SCENARIOS: readonly BuiltinScenarioEntry[] = [
  {
    id: "lost-credit-timeout-and-recovery",
    label: "Lost Credit Timeout & Recovery",
    description:
      "Destination credit leg times out with RESPONSE_LOST_AFTER_PROCESSING, testing ADR 0001 forward resolution from UNKNOWN to COMPLETED.",
    sourcePath: "docs/scenarios/lost-credit-timeout-and-recovery.yaml",
    format: "yaml",
    content: lostCreditYaml,
  },
];

export const DEFAULT_BUILTIN_SCENARIO_ID = BUILTIN_SCENARIOS[0].id;

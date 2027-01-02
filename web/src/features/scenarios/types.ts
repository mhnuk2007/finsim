import type { ConnectionMode, FaultBehavior, FaultType } from "@/api/types";

export const SUPPORTED_SCENARIO_VERSION = "finsim/scenario/v1";

export type ScenarioInputFormat = "auto" | "yaml" | "json";
export type DetectedScenarioFormat = "yaml" | "json";
export type ScenarioStepAction = "TRANSFER" | "RESOLVE" | "ADVANCE_TIME";

export interface ScenarioAccountEndpoint {
  institutionId: string;
  accountReference: string;
  /** Exact `<institutionId>:<accountReference>` form. */
  qualified: string;
}

export interface ScenarioAccountSpec {
  reference: string;
  /** Exact decimal string (up to 8 fractional digits); never a float. */
  initialBalance: string;
  currency: string;
  closed: boolean;
}

export interface ScenarioParticipantSpec {
  id: string;
  accounts: ScenarioAccountSpec[];
}

export interface ScenarioFaultRuleSpec {
  id: string;
  target: string;
  stage: string | null;
  type: FaultType;
  behavior: FaultBehavior;
  delayMs: number | null;
  /** Exact decimal string in [0, 1]. */
  probability: string;
  times: number | null;
  seed: string | null;
}

export interface ScenarioStepSpec {
  step: number;
  action: ScenarioStepAction;
  transactionId: string | null;
  idempotencyKey: string | null;
  targetStep: number | null;
  from: ScenarioAccountEndpoint | null;
  to: ScenarioAccountEndpoint | null;
  /** Exact decimal string (up to 8 fractional digits); never a float. */
  amount: string | null;
  currency: string | null;
  reference: string | null;
  expectedState: string | null;
  expectedPendingAction: string | null;
  expectedReasonCode: string | null;
  advanceBy: string | null;
  advanceTo: string | null;
}

export interface ScenarioBalanceAssertion {
  account: ScenarioAccountEndpoint;
  /** Exact decimal string (up to 8 fractional digits); never a float. */
  expectedBalance: string;
}

export interface ScenarioTraceExpectation {
  kind: string;
  stage: string | null;
  target: string | null;
  faultId: string | null;
  fromState: string | null;
  toState: string | null;
}

export interface ScenarioAssertionsSpec {
  balances: ScenarioBalanceAssertion[];
  trace: {
    mustIncludeEvents: ScenarioTraceExpectation[];
  };
}

export interface ScenarioDefinition {
  version: string;
  name: string;
  description: string | null;
  network: string;
  /** Stored as exact integer text to avoid precision loss outside Number.MAX_SAFE_INTEGER. */
  seed: string;
  startTime: string | null;
  participants: ScenarioParticipantSpec[];
  faultRules: ScenarioFaultRuleSpec[];
  steps: ScenarioStepSpec[];
  assertions: ScenarioAssertionsSpec;
}

export type ValidationSeverity = "error" | "warning";

export type ValidationIssueCode =
  | "EMPTY_INPUT"
  | "INVALID_SYNTAX"
  | "DUPLICATE_KEY"
  | "INVALID_ROOT"
  | "UNKNOWN_FIELD"
  | "MISSING_FIELD"
  | "INVALID_TYPE"
  | "UNSUPPORTED_VERSION"
  | "INVALID_VALUE"
  | "MONETARY_NUMBER_REJECTED"
  | "INVALID_DECIMAL_FORMAT"
  | "UNSAFE_INTEGER"
  | "DUPLICATE_ID"
  | "DUPLICATE_STEP"
  | "INVALID_ENDPOINT"
  | "UNDECLARED_PARTICIPANT"
  | "UNDECLARED_ACCOUNT"
  | "INVALID_ACTION"
  | "INVALID_FAULT_TYPE"
  | "INVALID_FAULT_BEHAVIOR"
  | "INVALID_DURATION"
  | "INVALID_TIMESTAMP"
  | "INVALID_ADVANCE_TIME"
  | "INVALID_RESOLVE_TARGET"
  | "INVALID_IDEMPOTENCY_KEY"
  | "NETWORK_MISMATCH"
  | "CLOSED_ACCOUNT";

export interface ScenarioValidationIssue {
  severity: ValidationSeverity;
  code: ValidationIssueCode;
  path: string;
  message: string;
}

export type ScenarioValidationResult =
  | {
      valid: true;
      format: DetectedScenarioFormat;
      scenario: ScenarioDefinition;
      issues: ScenarioValidationIssue[];
    }
  | {
      valid: false;
      format: DetectedScenarioFormat;
      scenario: null;
      issues: ScenarioValidationIssue[];
    };

export type CapabilitySupportStatus = "supported" | "planned" | "unsupported";

export interface ScenarioCapabilityItem {
  id: string;
  label: string;
  status: CapabilitySupportStatus;
  detail: string;
}

export function evaluateScenarioCapabilities(
  mode: ConnectionMode,
  scenario: ScenarioDefinition | null,
): ScenarioCapabilityItem[] {
  const items: ScenarioCapabilityItem[] = [
    {
      id: "schema-validation",
      label: "finsim/scenario/v1 loading and validation",
      status: "supported",
      detail: "Validates YAML/JSON structure, decimal money strings, participants, fault rules, steps, and assertions without mutating session state.",
    },
    {
      id: "demo-execution",
      label: "Isolated Demo execution",
      status: mode === "demo" ? "supported" : "planned",
      detail:
        mode === "demo"
          ? "Runs supported steps sequentially from a fresh isolated in-memory state without altering your active Demo session, balances, transfers, or fault rules."
          : "Available in Demo Mode. Switch to Demo Mode to run an isolated preview without touching Live API state.",
    },
    {
      id: "replay-comparison",
      label: "Normalized replay comparison",
      status: mode === "demo" ? "supported" : "planned",
      detail:
        mode === "demo"
          ? "Runs two fresh isolated executions and compares canonical SHA-256-hashed trace events and exact final balances, aligned with Java TraceNormalizer and ReplayComparator."
          : "Available in Demo Mode or via `finsim scenario run <file> --verify-replay` in the CLI.",
    },
    {
      id: "live-orchestration",
      label: "Live API scenario execution",
      status: mode === "live" ? "unsupported" : "planned",
      detail:
        mode === "live"
          ? "Live API does not yet expose a scenario orchestration endpoint. Use `finsim scenario run` in the CLI or switch to Demo Mode once Phase 2 ships."
          : "Deferred until backend scenario orchestration endpoints are available.",
    },
  ];

  if (scenario) {
    const usesClock =
      scenario.startTime !== null ||
      scenario.steps.some((step) => step.action === "ADVANCE_TIME");
    if (usesClock) {
      items.push({
        id: "virtual-clock-steps",
        label: "Virtual clock steps (startTime / ADVANCE_TIME)",
        status: "planned",
        detail:
          "Schema validation is active for startTime and ADVANCE_TIME. Execution against an isolated virtual clock is deferred to Phase 2.",
      });
    }
    const usesClosedAccounts = scenario.participants.some((p) =>
      p.accounts.some((a) => a.closed),
    );
    if (usesClosedAccounts) {
      items.push({
        id: "closed-accounts",
        label: "Closed account simulation",
        status: "planned",
        detail:
          "Closed account flags are validated in the schema. Isolated Demo execution support will be confirmed in Phase 2.",
      });
    }
  }

  return items;
}

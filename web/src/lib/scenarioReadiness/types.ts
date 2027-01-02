/** Experimental descriptors for discussion #499, not accepted wire contracts. */
export const REQUIREMENTS_VERSION = "finsim/readiness-requirements/v1" as const;
export const ENVIRONMENT_VERSION = "finsim/readiness-environment/v1" as const;
export const OBSERVATIONS_VERSION = "finsim/readiness-observations/v1" as const;
export const SCENARIO_VERSION = "finsim/scenario/v1" as const;
export type Mode = "demo" | "live" | "cli" | "ci";
export type Purpose = "execution" | "verification";
export type Scope = { kind: "platform" } | { kind: "participant"; participantId: string };
export interface CapabilityRef { scope: Scope; capability: string }
export interface Requirement extends CapabilityRef { id: string; purpose: Purpose }
export interface ScenarioRequirements {
  version: typeof REQUIREMENTS_VERSION;
  scenarioVersion: typeof SCENARIO_VERSION;
  scenarioId: string;
  networkId: string;
  supportedModes: readonly Mode[];
  requirements: readonly Requirement[];
}
/** Opaque context binding supplied by the adapter. Never include tokens in endpointId. */
export interface Context {
  mode: Mode;
  endpointId: string;
  networkId: string;
  runId: string;
  directoryRevision: string;
}
export interface ParticipantCapabilities {
  id: string;
  status: "ACTIVE" | "SUSPENDED";
  capabilities: readonly string[];
}
export interface EnvironmentCapabilities {
  version: typeof ENVIRONMENT_VERSION;
  context: Context;
  platformCapabilities: readonly string[];
  participants: readonly ParticipantCapabilities[];
}
export type Availability = "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN" | "FORBIDDEN";
export interface Observation extends CapabilityRef { availability: Availability }
export interface ReadinessObservations {
  version: typeof OBSERVATIONS_VERSION;
  context: Context;
  /** SUCCESS must mean a current authoritative read, not stale cached data. */
  discoveryStatus: "SUCCESS" | "LOADING" | "ERROR" | "STALE";
  capabilities: readonly Observation[];
}
export interface ReadinessInput {
  manifest: ScenarioRequirements;
  environment: EnvironmentCapabilities;
  observations: ReadinessObservations;
}
export type ReasonCode =
  | "SCENARIO_NETWORK_MISMATCH" | "MODE_UNSUPPORTED" | "CONTEXT_CHANGED"
  | "DISCOVERY_NOT_CURRENT" | "PLATFORM_CAPABILITY_MISSING"
  | "PARTICIPANT_NOT_ADVERTISED" | "PARTICIPANT_NOT_ACTIVE"
  | "PARTICIPANT_CAPABILITY_MISSING" | "OBSERVATION_MISSING"
  | "CAPABILITY_UNAVAILABLE" | "CAPABILITY_UNKNOWN" | "PERMISSION_DENIED";
export interface Reason {
  code: ReasonCode;
  purpose: Purpose;
  requirementId: string | null;
  scope?: Scope;
  capability?: string;
}
export interface ValidationIssue {
  code: "INVALID_SHAPE" | "VERSION_UNSUPPORTED" | "DUPLICATE_ID" | "DUPLICATE_CAPABILITY" | "NO_EXECUTION_REQUIREMENT";
  path: string;
}
export type VerificationReadiness = "AVAILABLE" | "INCOMPLETE" | "NOT_ASSESSED";
/** AVAILABLE means observations appear obtainable, never that a financial assertion passed. */
interface ResultBase {
  advisory: true;
  verification: VerificationReadiness;
  reasons: readonly Reason[];
}
export type ReadinessResult =
  | (ResultBase & { status: "READY"; canExecute: true; verification: "AVAILABLE" })
  | (ResultBase & { status: "VERIFICATION_INCOMPLETE"; canExecute: true; verification: "INCOMPLETE" })
  | (ResultBase & { status: "UNSUPPORTED" | "TEMPORARILY_UNAVAILABLE" | "STALE_CONTEXT"; canExecute: false })
  | (ResultBase & { status: "INVALID_INPUT"; canExecute: false; verification: "NOT_ASSESSED"; issues: readonly ValidationIssue[] });

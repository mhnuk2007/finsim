import { runScenarioIsolated, type ScenarioExecutionResult } from "./scenarioExecutor";
import { normalizeTraceEvents, type NormalizedTraceEvent } from "./traceNormalizer";
import type { ScenarioDefinition } from "./types";

const SCALE = 8;
const SCALE_FACTOR = 10n ** BigInt(SCALE);

function decimalToScaled(raw: string): bigint | null {
  const trimmed = raw.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ""] = unsigned.split(".");
  if (!/^\d+$/.test(intPart) || !/^\d{0,8}$/.test(fracPart)) {
    return null;
  }
  const scaled = BigInt(intPart) * SCALE_FACTOR + BigInt(fracPart.padEnd(SCALE, "0"));
  return negative ? -scaled : scaled;
}

export interface ReplayEventDiffRow {
  index: number;
  run1: NormalizedTraceEvent | null;
  run2: NormalizedTraceEvent | null;
  matched: boolean;
  diffs: string[];
}

export interface ReplayVerificationResult {
  equivalent: boolean;
  diffs: string[];
  normalizedRun1: NormalizedTraceEvent[];
  normalizedRun2: NormalizedTraceEvent[];
  eventRows: ReplayEventDiffRow[];
  summary: string;
}

export interface ScenarioReplayReport {
  initialRun: ScenarioExecutionResult;
  replayRun: ScenarioExecutionResult;
  verification: ReplayVerificationResult;
  passed: boolean;
}

const COMPARED_EVENT_FIELDS: readonly (keyof Omit<NormalizedTraceEvent, "sequenceIndex">)[] = [
  "transferId",
  "kind",
  "stage",
  "target",
  "requestMethod",
  "requestPath",
  "requestPayloadHash",
  "responsePayloadHash",
  "faultId",
  "fromState",
  "toState",
  "virtualAt",
];

function diffNormalizedEvents(
  index: number,
  e1: NormalizedTraceEvent,
  e2: NormalizedTraceEvent,
): string[] {
  const eventDiffs: string[] = [];
  for (const field of COMPARED_EVENT_FIELDS) {
    const v1 = e1[field];
    const v2 = e2[field];
    if (v1 !== v2) {
      eventDiffs.push(`Trace[${index}].${field} diverged: run1='${v1}' vs run2='${v2}'`);
    }
  }
  return eventDiffs;
}

function balanceMapFromRun(run: ScenarioExecutionResult): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of run.balances) {
    map.set(b.account, b.actualBalance);
  }
  return map;
}

function compareBalances(
  run1: ScenarioExecutionResult,
  run2: ScenarioExecutionResult,
  diffs: string[],
): void {
  const b1Map = balanceMapFromRun(run1);
  const b2Map = balanceMapFromRun(run2);
  const accounts = [...new Set([...b1Map.keys(), ...b2Map.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );
  for (const account of accounts) {
    const v1 = b1Map.get(account) ?? null;
    const v2 = b2Map.get(account) ?? null;
    if (v1 === null || v2 === null) {
      diffs.push(
        `Balance presence diverged for '${account}': run1=${v1 ?? "<missing>"} vs run2=${v2 ?? "<missing>"}`,
      );
      continue;
    }
    const s1 = decimalToScaled(v1);
    const s2 = decimalToScaled(v2);
    const equal = s1 !== null && s2 !== null ? s1 === s2 : v1 === v2;
    if (!equal) {
      diffs.push(`Final balance diverged for '${account}': run1=${v1} vs run2=${v2}`);
    }
  }
}

/**
 * Compares two independently executed scenario runs for canonical trace equivalence and exact
 * participant balance identity, mirroring Java `ReplayComparator`.
 */
export function compareReplayRuns(
  run1: ScenarioExecutionResult,
  run2: ScenarioExecutionResult,
): ReplayVerificationResult {
  const normalizedRun1 = normalizeTraceEvents(run1.trace);
  const normalizedRun2 = normalizeTraceEvents(run2.trace);
  const diffs: string[] = [];

  if (normalizedRun1.length !== normalizedRun2.length) {
    diffs.push(
      `Normalized trace length mismatch: run1=${normalizedRun1.length} events, run2=${normalizedRun2.length} events`,
    );
  }

  const maxLen = Math.max(normalizedRun1.length, normalizedRun2.length);
  const eventRows: ReplayEventDiffRow[] = [];
  for (let i = 0; i < maxLen; i++) {
    const e1 = normalizedRun1[i] ?? null;
    const e2 = normalizedRun2[i] ?? null;
    if (e1 && e2) {
      const eventDiffs = diffNormalizedEvents(i, e1, e2);
      diffs.push(...eventDiffs);
      eventRows.push({
        index: i,
        run1: e1,
        run2: e2,
        matched: eventDiffs.length === 0,
        diffs: eventDiffs,
      });
    } else if (e1) {
      const msg = `Trace[${i}] extra event in run1: ${e1.kind} ${e1.stage}`;
      diffs.push(msg);
      eventRows.push({ index: i, run1: e1, run2: null, matched: false, diffs: [msg] });
    } else if (e2) {
      const msg = `Trace[${i}] extra event in run2: ${e2.kind} ${e2.stage}`;
      diffs.push(msg);
      eventRows.push({ index: i, run1: null, run2: e2, matched: false, diffs: [msg] });
    }
  }

  compareBalances(run1, run2, diffs);

  const equivalent = diffs.length === 0;
  const summary = equivalent
    ? `Replay verification PASSED (${normalizedRun1.length} normalized trace events matched identically).`
    : `Replay verification FAILED with ${diffs.length} divergence(s).`;

  return {
    equivalent,
    diffs,
    normalizedRun1,
    normalizedRun2,
    eventRows,
    summary,
  };
}

/** Executes a scenario twice in two fresh, independently initialized isolated environments. */
export function runScenarioWithReplay(scenario: ScenarioDefinition): ScenarioReplayReport {
  const initialRun = runScenarioIsolated(scenario);
  const replayRun = runScenarioIsolated(scenario);
  const verification = compareReplayRuns(initialRun, replayRun);
  return {
    initialRun,
    replayRun,
    verification,
    passed: initialRun.passed && replayRun.passed && verification.equivalent,
  };
}

/** Builds the equivalent CLI replay verification command for a scenario path or file label. */
export function formatCliVerifyCommand(sourceLabel: string): string {
  const trimmed = sourceLabel.trim();
  const target =
    trimmed && trimmed !== "Custom input" ? trimmed : "path/to/your-scenario.yaml";
  const needsQuotes = /\s/.test(target);
  const safeTarget = needsQuotes ? `"${target}"` : target;
  return `finsim scenario run ${safeTarget} --verify-replay`;
}

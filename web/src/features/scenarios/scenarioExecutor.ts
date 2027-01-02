import type { FaultBehavior, FaultType } from "@/api/types";
import {
  formatIsoDurationNanos,
  formatIsoInstantNanos,
  parseIsoDurationNanos,
  parseIsoInstantNanos,
} from "./scenarioParser";
import type {
  ScenarioDefinition,
  ScenarioFaultRuleSpec,
  ScenarioStepAction,
  ScenarioStepSpec,
  ScenarioTraceExpectation,
} from "./types";

const SCALE = 8;
const SCALE_FACTOR = 10n ** BigInt(SCALE);
const DOMAIN_PREFIX = "finsim:scenario:v1:";

const STAGE_ALIASES: Record<string, string> = {
  DEBIT: "DEBIT",
  DEBIT_SOURCE: "DEBIT",
  CREDIT: "CREDIT",
  CREDIT_DESTINATION: "CREDIT",
  RESOLVE_CREDIT: "CREDIT",
  COMPENSATE_UNFULFILLED: "CREDIT",
  REVERSAL: "REVERSAL",
  RESOLVE_REVERSAL: "REVERSAL",
  ATM_DISPENSE: "ATM_DISPENSE",
  QUERY_DISPENSE: "QUERY_DISPENSE",
};

// Constants matching Java `DeterministicRandom` / `java.util.Random`.
const JAVA_LCG_MULTIPLIER = 0x5deece66dn;
const JAVA_LCG_INCREMENT = 0xbn;
const JAVA_LCG_MASK = (1n << 48n) - 1n;
const DOUBLE_UNIT = 9007199254740992; // 2^53

/**
 * Exact TypeScript port of Java `DeterministicRandom.nextDouble()` (`java.util.Random` 48-bit LCG).
 * Keeps browser and Java scenario fault probability streams identical for any signed 64-bit seed.
 */
export function createJavaRandomStream(seedText: string): () => number {
  let cursor = (BigInt(seedText) ^ JAVA_LCG_MULTIPLIER) & JAVA_LCG_MASK;
  const nextBits = (bits: number): bigint => {
    cursor = (cursor * JAVA_LCG_MULTIPLIER + JAVA_LCG_INCREMENT) & JAVA_LCG_MASK;
    return cursor >> BigInt(48 - bits);
  };
  return () => {
    const hi = nextBits(26);
    const lo = nextBits(27);
    return Number((hi << 27n) + lo) / DOUBLE_UNIT;
  };
}

// Pure synchronous SHA-256 (FIPS 180-4) so isolated scenario execution stays deterministic and
// synchronous in both browsers and Node without relying on async Web Crypto or external packages.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = BigInt(bytes.length) * 8n;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const lenView = new DataView(padded.buffer);
  lenView.setBigUint64(paddedLen - 8, bitLen, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = lenView.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

/** Matches Java `DeterministicIdGenerator.derive(seed, stepIndex)` exactly. */
export function deriveDeterministicStepId(scenarioSeed: string, stepIndex: number): string {
  if (stepIndex < 1) {
    throw new Error("stepIndex must be >= 1");
  }
  return sha256Hex(`${DOMAIN_PREFIX}${scenarioSeed}:${stepIndex}`).slice(0, 32);
}

/** Parses a decimal string with up to 8 fractional digits into exact `bigint` minor units (scale 8). */
function parseFixedDecimal(raw: string): bigint {
  const trimmed = raw.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ""] = unsigned.split(".");
  if (!/^\d+$/.test(intPart) || !/^\d{0,8}$/.test(fracPart)) {
    throw new Error(`Invalid decimal string: '${raw}'`);
  }
  const scaled = BigInt(intPart) * SCALE_FACTOR + BigInt(fracPart.padEnd(SCALE, "0"));
  return negative ? -scaled : scaled;
}

/** Formats exact scale-8 `bigint` back to a decimal string with minimum 2 fractional digits (up to 8). */
function formatFixedDecimal(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const intPart = abs / SCALE_FACTOR;
  const fracRaw = (abs % SCALE_FACTOR).toString().padStart(SCALE, "0");
  const trimmedFrac = fracRaw.replace(/0+$/, "");
  const frac = trimmedFrac.length >= 2 ? trimmedFrac : trimmedFrac.padEnd(2, "0");
  return `${negative ? "-" : ""}${intPart.toString()}.${frac}`;
}

export interface ScenarioTraceEvent {
  sequence: number;
  transactionId: string;
  kind: "STAGE" | "STATE_CHANGE" | "FAULT_INJECTED" | "OUTBOUND_CALL" | "TIME_ADVANCED";
  stage: string;
  target: string | null;
  httpMethod: "POST" | "GET" | null;
  requestPath: string | null;
  request: Record<string, unknown> | null;
  response: Record<string, unknown> | null;
  faultId: string | null;
  fromState: string | null;
  toState: string | null;
  virtualAt: string;
  /** Presentation-only marker for DUPLICATE_DELIVERY attempts; ignored by Phase 3 normalization. */
  attempt?: number;
}

export interface ScenarioStepOutcome {
  step: number;
  action: ScenarioStepAction;
  transactionId: string;
  idempotencyKey: string | null;
  state: string;
  pendingAction: string;
  reasonCode: string | null;
  needsManualReview: boolean;
  expectedState: string | null;
  expectedPendingAction: string | null;
  expectedReasonCode: string | null;
  passed: boolean;
  failures: string[];
}

export interface ScenarioBalanceOutcome {
  account: string;
  currency: string;
  initialBalance: string;
  actualBalance: string;
  expectedBalance: string | null;
  passed: boolean;
}

export interface ScenarioAssertionOutcome {
  kind: "STEP" | "BALANCE" | "TRACE";
  label: string;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface ScenarioExecutionResult {
  scenarioName: string;
  network: string;
  seed: string;
  startedVirtualTime: string;
  finalVirtualTime: string;
  passed: boolean;
  steps: ScenarioStepOutcome[];
  balances: ScenarioBalanceOutcome[];
  assertions: ScenarioAssertionOutcome[];
  trace: ScenarioTraceEvent[];
  failures: string[];
}

export interface ScenarioExecutionOptions {
  /**
   * Optional internal seam allowing deterministic participant status-query outcomes
   * (e.g., inconclusive timeouts or rejected reversal status) without extending the public DSL.
   */
  queryLegStatus?: (
    targetInstitution: string,
    legTxId: string,
    direction: "DEBIT" | "CREDIT",
    defaultLookup: () => ScenarioLegStatusRecord | null,
  ) => { inconclusive: boolean; record: ScenarioLegStatusRecord | null };
}

export interface ScenarioLegStatusRecord {
  transactionId: string;
  direction: "DEBIT" | "CREDIT";
  status: "COMPLETED" | "REJECTED";
  reasonCode: string | null;
  participantReference: string;
  provenance: "SYNTHETIC";
}

interface RuntimeFaultRule extends ScenarioFaultRuleSpec {
  remainingCount: number | null;
  probabilityValue: number;
  effectiveSeed: string;
}

interface AccountState {
  reference: string;
  currency: string;
  closed: boolean;
  initialScaled: bigint;
  balanceScaled: bigint;
}

interface LegDispatchResult {
  status: "COMPLETED" | "REJECTED" | "TIMED_OUT";
  participantReference: string | null;
  reasonCode: string | null;
  errorMessage: string | null;
}

interface LegRecord {
  transactionId: string;
  direction: "DEBIT" | "CREDIT";
  status: "COMPLETED" | "REJECTED";
  reasonCode: string | null;
  participantReference: string;
  provenance: "SYNTHETIC";
}

interface TransferRecord {
  transactionId: string;
  networkId: string;
  idempotencyKey: string;
  fromInst: string;
  fromAccount: string;
  toInst: string;
  toAccount: string;
  amountScaled: bigint;
  amountText: string;
  currency: string;
  reference: string;
  state: string;
  pendingAction: string;
  reasonCode: string | null;
  pendingReversalReason: string | null;
  needsManualReview: boolean;
}

function legRequestPayload(
  transactionId: string,
  direction: "DEBIT" | "CREDIT",
  accountReference: string,
  amount: string,
  currency: string,
  reference: string,
  reversalOf: string | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    transactionId,
    direction,
    accountReference,
    money: { amount, currency },
    reference,
    provenance: "SYNTHETIC",
  };
  if (reversalOf !== null) {
    payload.reversalOf = reversalOf;
  }
  return payload;
}

function legResultToTraceMap(result: LegDispatchResult): Record<string, unknown> {
  const map: Record<string, unknown> = { status: result.status };
  if (result.participantReference !== null) {
    map.participantReference = result.participantReference;
  }
  if (result.reasonCode !== null) {
    map.reasonCode = result.reasonCode;
  }
  if (result.errorMessage !== null) {
    map.errorMessage = result.errorMessage;
  }
  return map;
}

function matchesStage(ruleStage: string | null, callStage: string | null): boolean {
  if (!ruleStage || !ruleStage.trim()) return true;
  if (!callStage || !callStage.trim()) return false;
  if (ruleStage.toUpperCase() === callStage.toUpperCase()) return true;
  const normalizedRule = ruleStage.trim().toUpperCase();
  if (normalizedRule === "DEBIT" || normalizedRule === "CREDIT" || normalizedRule === "REVERSAL") {
    return STAGE_ALIASES[callStage.trim().toUpperCase()] === normalizedRule;
  }
  return false;
}

function matchesTraceExpectation(exp: ScenarioTraceExpectation, evt: ScenarioTraceEvent): boolean {
  if (exp.kind !== evt.kind) return false;
  if (exp.stage !== null && exp.stage !== evt.stage) return false;
  if (exp.target !== null && exp.target !== evt.target) return false;
  if (exp.faultId !== null && exp.faultId !== evt.faultId) return false;
  if (exp.fromState !== null && exp.fromState !== evt.fromState) return false;
  if (exp.toState !== null && exp.toState !== evt.toState) return false;
  return true;
}

function formatTraceExpectation(exp: ScenarioTraceExpectation): string {
  const parts = [`kind=${exp.kind}`];
  if (exp.stage) parts.push(`stage=${exp.stage}`);
  if (exp.target) parts.push(`target=${exp.target}`);
  if (exp.faultId) parts.push(`faultId=${exp.faultId}`);
  if (exp.fromState) parts.push(`fromState=${exp.fromState}`);
  if (exp.toState) parts.push(`toState=${exp.toState}`);
  return parts.join(", ");
}

class IsolatedParticipantLedger {
  readonly accounts = new Map<string, AccountState>();
  readonly supportedCurrencies = new Set<string>();
  private readonly idempotency = new Map<string, { sig: string; result: LegDispatchResult }>();
  private readonly legs = new Map<string, LegRecord>();
  private readonly completedDebitAmounts = new Map<string, bigint>();
  private readonly completedDebitAccounts = new Map<string, string>();
  private readonly reversedDebits = new Set<string>();
  private sequence = 0;

  constructor(
    readonly institutionId: string,
    accountSpecs: ScenarioDefinition["participants"][number]["accounts"],
  ) {
    for (const spec of accountSpecs) {
      const scaled = parseFixedDecimal(spec.initialBalance);
      this.accounts.set(spec.reference, {
        reference: spec.reference,
        currency: spec.currency,
        closed: spec.closed,
        initialScaled: scaled,
        balanceScaled: scaled,
      });
      this.supportedCurrencies.add(spec.currency);
    }
  }

  applyLeg(
    idempotencyKey: string,
    txId: string,
    direction: "DEBIT" | "CREDIT",
    accountRef: string,
    amountScaled: bigint,
    currency: string,
    reference: string,
    reversalOf: string | null,
  ): LegDispatchResult {
    const sig = JSON.stringify([
      txId,
      direction,
      accountRef,
      amountScaled.toString(),
      currency,
      reference,
      reversalOf,
    ]);
    const existing = this.idempotency.get(idempotencyKey);
    if (existing) {
      if (existing.sig !== sig) {
        return {
          status: "REJECTED",
          participantReference: null,
          reasonCode: "IDEMPOTENCY_CONFLICT",
          errorMessage: "Different request body",
        };
      }
      return existing.result;
    }

    const result = this.processLeg(txId, direction, accountRef, amountScaled, currency, reversalOf);
    this.idempotency.set(idempotencyKey, { sig, result });
    return result;
  }

  private processLeg(
    txId: string,
    direction: "DEBIT" | "CREDIT",
    accountRef: string,
    amountScaled: bigint,
    currency: string,
    reversalOf: string | null,
  ): LegDispatchResult {
    const legKey = `${txId}\u0000${direction}`;
    if (this.legs.has(legKey)) {
      return {
        status: "REJECTED",
        participantReference: null,
        reasonCode: "DUPL",
        errorMessage: "Leg already exists",
      };
    }
    if (!this.supportedCurrencies.has(currency)) {
      return this.rememberRejection(legKey, txId, direction, "AM03", "Unsupported currency");
    }
    if (amountScaled <= 0n) {
      return this.rememberRejection(legKey, txId, direction, "AM02", "Amount must be positive");
    }
    const account = this.accounts.get(accountRef);
    if (!account) {
      return this.rememberRejection(legKey, txId, direction, "AC01", "Unknown account");
    }
    if (account.currency !== currency) {
      return this.rememberRejection(legKey, txId, direction, "AM03", "Account currency mismatch");
    }
    if (account.closed) {
      return this.rememberRejection(legKey, txId, direction, "AC04", "Account is closed");
    }

    if (reversalOf !== null) {
      const origAmt = this.completedDebitAmounts.get(reversalOf);
      const origAcc = this.completedDebitAccounts.get(reversalOf);
      if (
        origAmt === undefined ||
        origAcc === undefined ||
        origAcc !== accountRef ||
        origAmt !== amountScaled
      ) {
        return this.rememberRejection(
          legKey,
          txId,
          direction,
          "MS03",
          "reversalOf does not match a completed debit",
        );
      }
      if (this.reversedDebits.has(reversalOf)) {
        return this.rememberRejection(legKey, txId, direction, "DUPL", "Debit already reversed");
      }
    }

    if (direction === "DEBIT") {
      if (account.balanceScaled < amountScaled) {
        return this.rememberRejection(legKey, txId, direction, "AM04", "Insufficient funds");
      }
      account.balanceScaled -= amountScaled;
      this.completedDebitAmounts.set(txId, amountScaled);
      this.completedDebitAccounts.set(txId, accountRef);
    } else {
      account.balanceScaled += amountScaled;
      if (reversalOf !== null) {
        this.reversedDebits.add(reversalOf);
      }
    }

    const ref = `sim-${this.institutionId}-${++this.sequence}`;
    this.legs.set(legKey, {
      transactionId: txId,
      direction,
      status: "COMPLETED",
      reasonCode: null,
      participantReference: ref,
      provenance: "SYNTHETIC",
    });
    return {
      status: "COMPLETED",
      participantReference: ref,
      reasonCode: null,
      errorMessage: null,
    };
  }

  private rememberRejection(
    legKey: string,
    txId: string,
    direction: "DEBIT" | "CREDIT",
    reasonCode: string,
    errorMessage: string,
  ): LegDispatchResult {
    const ref = `sim-${this.institutionId}-${++this.sequence}`;
    this.legs.set(legKey, {
      transactionId: txId,
      direction,
      status: "REJECTED",
      reasonCode,
      participantReference: ref,
      provenance: "SYNTHETIC",
    });
    return {
      status: "REJECTED",
      // Java `LegDispatchResult.rejected(code, msg)` omits participantReference on payment responses.
      participantReference: null,
      reasonCode,
      errorMessage,
    };
  }

  queryStatus(txId: string, direction: "DEBIT" | "CREDIT"): LegRecord | null {
    return this.legs.get(`${txId}\u0000${direction}`) ?? null;
  }
}

/**
 * Runs a validated `finsim/scenario/v1` definition sequentially inside a fresh, completely isolated
 * in-memory environment. Never touches the active Cockpit Demo session or Live API.
 */
export function runScenarioIsolated(
  scenario: ScenarioDefinition,
  options: ScenarioExecutionOptions = {},
): ScenarioExecutionResult {
  const startedNanos = scenario.startTime ? (parseIsoInstantNanos(scenario.startTime) ?? 0n) : 0n;
  let virtualTimeNanos = startedNanos;
  const startedVirtualTime = formatIsoInstantNanos(startedNanos);
  const currentVirtualIso = () => formatIsoInstantNanos(virtualTimeNanos);

  const participants = new Map<string, IsolatedParticipantLedger>();
  for (const spec of scenario.participants) {
    participants.set(spec.id, new IsolatedParticipantLedger(spec.id, spec.accounts));
  }

  const faultRules: RuntimeFaultRule[] = scenario.faultRules.map((rule) => ({
    ...rule,
    remainingCount: rule.times,
    // Matches Java `FaultRuleSpec.toFaultRule()` using double probability (separate from money bigint math).
    probabilityValue: Number(rule.probability),
    effectiveSeed: rule.seed ?? scenario.seed,
  }));
  const prngs = new Map<string, () => number>();

  const transfersById = new Map<string, TransferRecord>();
  const transfersByKey = new Map<string, TransferRecord>();
  const trace: ScenarioTraceEvent[] = [];
  let traceSeq = 0;

  const pushTrace = (
    event: Omit<ScenarioTraceEvent, "sequence" | "virtualAt"> & { virtualAt?: string },
  ) => {
    trace.push({
      sequence: ++traceSeq,
      virtualAt: event.virtualAt ?? currentVirtualIso(),
      ...event,
    });
  };

  const recordStage = (transactionId: string, stage: string) => {
    pushTrace({
      transactionId,
      kind: "STAGE",
      stage,
      // Java `TraceEvent.stage(...)` leaves `target` null.
      target: null,
      httpMethod: null,
      requestPath: null,
      request: null,
      response: null,
      faultId: null,
      fromState: null,
      toState: null,
    });
  };

  const recordStateChange = (
    transactionId: string,
    stage: string,
    fromState: string | null,
    toState: string,
  ) => {
    pushTrace({
      transactionId,
      kind: "STATE_CHANGE",
      stage,
      // Java `TraceEvent.stateChange(...)` leaves `target` null.
      target: null,
      httpMethod: null,
      requestPath: null,
      request: null,
      response: null,
      faultId: null,
      fromState,
      toState,
    });
  };

  const recordStageAndTransition = (
    transactionId: string,
    stage: string,
    fromState: string | null,
    toState: string,
  ) => {
    recordStage(transactionId, stage);
    recordStateChange(transactionId, stage, fromState, toState);
  };

  const evaluateFault = (
    targetInstitution: string,
    stage: string,
  ): {
    rule: RuntimeFaultRule;
    type: FaultType;
    behavior: FaultBehavior;
  } | null => {
    for (const rule of faultRules) {
      if (rule.target.toLowerCase() !== targetInstitution.toLowerCase()) continue;
      if (!matchesStage(rule.stage, stage)) continue;
      if (rule.remainingCount !== null && rule.remainingCount <= 0) continue;

      let triggers = false;
      if (rule.probabilityValue >= 1.0) {
        triggers = true;
      } else if (rule.probabilityValue <= 0.0) {
        triggers = false;
      } else {
        let stream = prngs.get(rule.id);
        if (!stream) {
          stream = createJavaRandomStream(rule.effectiveSeed);
          prngs.set(rule.id, stream);
        }
        triggers = stream() < rule.probabilityValue;
      }

      if (triggers) {
        if (rule.remainingCount !== null) {
          rule.remainingCount = Math.max(0, rule.remainingCount - 1);
        }
        return { rule, type: rule.type, behavior: rule.behavior };
      }
    }
    return null;
  };

  const sendLeg = (
    transferId: string,
    stage: string,
    targetInstitution: string,
    legTxId: string,
    idempotencyKey: string,
    direction: "DEBIT" | "CREDIT",
    accountRef: string,
    amountScaled: bigint,
    amountText: string,
    currency: string,
    reference: string,
    reversalOf: string | null,
  ): LegDispatchResult => {
    const ledger = participants.get(targetInstitution);
    if (!ledger) {
      return {
        status: "REJECTED",
        participantReference: null,
        reasonCode: "PARTICIPANT_UNKNOWN",
        errorMessage: `Unknown participant institution: ${targetInstitution}`,
      };
    }

    const endpoint = "/finsim/v1/payments";
    const payload = legRequestPayload(
      legTxId,
      direction,
      accountRef,
      amountText,
      currency,
      reference,
      reversalOf,
    );
    const callVirtualAt = currentVirtualIso();

    const fault = evaluateFault(targetInstitution, stage);
    let duplicateTriggered = false;
    if (fault) {
      pushTrace({
        transactionId: transferId,
        kind: "FAULT_INJECTED",
        stage,
        target: targetInstitution,
        httpMethod: null,
        requestPath: null,
        request: null,
        response: null,
        faultId: fault.rule.id,
        fromState: null,
        toState: null,
        virtualAt: callVirtualAt,
      });

      if (fault.type === "TIMEOUT") {
        if (fault.behavior === "RESPONSE_LOST_AFTER_PROCESSING") {
          ledger.applyLeg(
            idempotencyKey,
            legTxId,
            direction,
            accountRef,
            amountScaled,
            currency,
            reference,
            reversalOf,
          );
        }
        const timedOut: LegDispatchResult = {
          status: "TIMED_OUT",
          participantReference: null,
          reasonCode: null,
          errorMessage: `Simulated ${fault.behavior} timeout on target ${targetInstitution}`,
        };
        pushTrace({
          transactionId: transferId,
          kind: "OUTBOUND_CALL",
          stage,
          target: targetInstitution,
          httpMethod: "POST",
          requestPath: endpoint,
          request: payload,
          response: legResultToTraceMap(timedOut),
          faultId: null,
          fromState: null,
          toState: null,
          virtualAt: callVirtualAt,
        });
        return timedOut;
      }

      if (fault.type === "DUPLICATE_DELIVERY") {
        duplicateTriggered = true;
        const first = ledger.applyLeg(
          idempotencyKey,
          legTxId,
          direction,
          accountRef,
          amountScaled,
          currency,
          reference,
          reversalOf,
        );
        pushTrace({
          transactionId: transferId,
          kind: "OUTBOUND_CALL",
          stage,
          target: targetInstitution,
          httpMethod: "POST",
          requestPath: endpoint,
          request: payload,
          response: legResultToTraceMap(first),
          faultId: null,
          fromState: null,
          toState: null,
          virtualAt: callVirtualAt,
          attempt: 1,
        });
      }
    }

    const outcome = ledger.applyLeg(
      idempotencyKey,
      legTxId,
      direction,
      accountRef,
      amountScaled,
      currency,
      reference,
      reversalOf,
    );
    pushTrace({
      transactionId: transferId,
      kind: "OUTBOUND_CALL",
      stage,
      target: targetInstitution,
      httpMethod: "POST",
      requestPath: endpoint,
      request: payload,
      response: legResultToTraceMap(outcome),
      faultId: null,
      fromState: null,
      toState: null,
      virtualAt: callVirtualAt,
      ...(duplicateTriggered ? { attempt: 2 } : {}),
    });
    return outcome;
  };

  const statusRecordToTraceMap = (record: ScenarioLegStatusRecord): Record<string, unknown> => {
    // Matches Java `InMemoryScenarioEnvironment.queryStatus(...)`: omit `reasonCode` when absent/null.
    const map: Record<string, unknown> = {
      transactionId: record.transactionId,
      direction: record.direction,
      status: record.status,
      participantReference: record.participantReference,
      provenance: record.provenance,
    };
    if (record.reasonCode !== null) {
      map.reasonCode = record.reasonCode;
    }
    return map;
  };

  const queryLeg = (
    transferId: string,
    stage: string,
    targetInstitution: string,
    legTxId: string,
    direction: "DEBIT" | "CREDIT",
  ): { inconclusive: boolean; record: LegRecord | null } => {
    recordStage(transferId, stage);
    const endpoint = `/finsim/v1/payments/${legTxId}?leg=${direction}`;
    const callVirtualAt = currentVirtualIso();
    const request = { transactionId: legTxId, leg: direction };
    const ledger = participants.get(targetInstitution);
    if (!ledger) {
      pushTrace({
        transactionId: transferId,
        kind: "OUTBOUND_CALL",
        stage,
        target: targetInstitution,
        httpMethod: "GET",
        requestPath: endpoint,
        request,
        response: { error: `Unknown participant institution: ${targetInstitution}` },
        faultId: null,
        fromState: null,
        toState: null,
        virtualAt: callVirtualAt,
      });
      return { inconclusive: true, record: null };
    }
    // Java `BaseScenarioExecutor.queryLeg()` calls `fetchLegStatus()` directly without evaluating
    // configured payment fault rules.
    const defaultLookup = () => ledger.queryStatus(legTxId, direction);
    const result = options.queryLegStatus
      ? options.queryLegStatus(targetInstitution, legTxId, direction, defaultLookup)
      : { inconclusive: false, record: defaultLookup() };

    if (result.inconclusive) {
      pushTrace({
        transactionId: transferId,
        kind: "OUTBOUND_CALL",
        stage,
        target: targetInstitution,
        httpMethod: "GET",
        requestPath: endpoint,
        request,
        response: { error: "Status query inconclusive" },
        faultId: null,
        fromState: null,
        toState: null,
        virtualAt: callVirtualAt,
      });
      return { inconclusive: true, record: null };
    }
    pushTrace({
      transactionId: transferId,
      kind: "OUTBOUND_CALL",
      stage,
      target: targetInstitution,
      httpMethod: "GET",
      requestPath: endpoint,
      request,
      response: result.record ? statusRecordToTraceMap(result.record) : null,
      faultId: null,
      fromState: null,
      toState: null,
      virtualAt: callVirtualAt,
    });
    return { inconclusive: false, record: result.record };
  };

  const executeReversal = (transfer: TransferRecord, failureReason: string | null) => {
    recordStage(transfer.transactionId, "resolve_reversal");
    const destReason = failureReason && failureReason.trim() ? failureReason : "REJECTED";
    const revId = `${transfer.transactionId}-rev`;
    const reversalResult = sendLeg(
      transfer.transactionId,
      "resolve_reversal",
      transfer.fromInst,
      revId,
      revId,
      "CREDIT",
      transfer.fromAccount,
      transfer.amountScaled,
      transfer.amountText,
      transfer.currency,
      `Reversal of ${transfer.transactionId}`,
      transfer.transactionId,
    );
    if (reversalResult.status === "COMPLETED") {
      transfer.state = "REJECTED";
      transfer.reasonCode = destReason;
      transfer.pendingAction = "NONE";
      transfer.needsManualReview = false;
      recordStateChange(transfer.transactionId, "resolve_reversal", "UNKNOWN", "REJECTED");
    } else if (reversalResult.status === "REJECTED") {
      transfer.state = "UNKNOWN";
      transfer.pendingAction = "REVERSE_DEBIT";
      transfer.pendingReversalReason = destReason;
      transfer.needsManualReview = true;
    } else {
      transfer.state = "UNKNOWN";
      transfer.pendingAction = "REVERSE_DEBIT";
      transfer.pendingReversalReason = destReason;
      transfer.needsManualReview = false;
    }
  };

  // Mirrors Java `BaseScenarioExecutor.resolvePendingReversal`: query the original reversal
  // (`<transactionId>-rev`) BEFORE ever resending it.
  const resolvePendingReversal = (transfer: TransferRecord) => {
    const revId = `${transfer.transactionId}-rev`;
    const destReason =
      transfer.pendingReversalReason && transfer.pendingReversalReason.trim()
        ? transfer.pendingReversalReason
        : "REJECTED";
    const revQuery = queryLeg(
      transfer.transactionId,
      "query_reversal",
      transfer.fromInst,
      revId,
      "CREDIT",
    );
    if (revQuery.inconclusive) {
      // ADR 0001 Row 7: Reversal query timed out/errored -> stay UNKNOWN with REVERSE_DEBIT.
      return;
    }
    if (revQuery.record) {
      if (revQuery.record.status === "COMPLETED") {
        transfer.state = "REJECTED";
        transfer.reasonCode = destReason;
        transfer.pendingAction = "NONE";
        transfer.needsManualReview = false;
        recordStageAndTransition(
          transfer.transactionId,
          "resolve_reversal",
          "UNKNOWN",
          "REJECTED",
        );
        return;
      }
      if (revQuery.record.status === "REJECTED") {
        transfer.pendingAction = "REVERSE_DEBIT";
        transfer.needsManualReview = true;
        return;
      }
      return;
    }
    // Confirmed absent -> safe to resend the original reversal with `<transactionId>-rev`.
    executeReversal(transfer, destReason);
  };

  const resolveTransfer = (transfer: TransferRecord) => {
    if (transfer.state === "COMPLETED" || transfer.state === "REJECTED") {
      return;
    }
    if (transfer.pendingAction === "REVERSE_DEBIT") {
      resolvePendingReversal(transfer);
      return;
    }

    const debitQuery = queryLeg(
      transfer.transactionId,
      "query_debit",
      transfer.fromInst,
      transfer.transactionId,
      "DEBIT",
    );
    if (debitQuery.inconclusive) return;
    if (!debitQuery.record) {
      transfer.state = "REJECTED";
      transfer.reasonCode = "FINSIM_TIMEOUT";
      transfer.pendingAction = "NONE";
      recordStageAndTransition(
        transfer.transactionId,
        "resolve",
        "UNKNOWN",
        "REJECTED",
      );
      return;
    }
    if (debitQuery.record.status === "REJECTED") {
      transfer.state = "REJECTED";
      transfer.reasonCode = debitQuery.record.reasonCode ?? "REJECTED";
      transfer.pendingAction = "NONE";
      recordStageAndTransition(
        transfer.transactionId,
        "resolve",
        "UNKNOWN",
        "REJECTED",
      );
      return;
    }

    const creditQuery = queryLeg(
      transfer.transactionId,
      "query_credit",
      transfer.toInst,
      transfer.transactionId,
      "CREDIT",
    );
    if (creditQuery.inconclusive) return;
    if (creditQuery.record?.status === "COMPLETED") {
      transfer.state = "COMPLETED";
      transfer.pendingAction = "NONE";
      recordStageAndTransition(
        transfer.transactionId,
        "resolve",
        "UNKNOWN",
        "COMPLETED",
      );
      return;
    }
    if (creditQuery.record?.status === "REJECTED") {
      executeReversal(transfer, creditQuery.record.reasonCode);
      return;
    }

    // Confirmed debit + confirmed missing credit => forward retry with original credit leg key (ADR 0001).
    recordStage(transfer.transactionId, "resolve_credit");
    const retryResult = sendLeg(
      transfer.transactionId,
      "resolve_credit",
      transfer.toInst,
      transfer.transactionId,
      `${transfer.transactionId}-credit`,
      "CREDIT",
      transfer.toAccount,
      transfer.amountScaled,
      transfer.amountText,
      transfer.currency,
      transfer.reference,
      null,
    );
    if (retryResult.status === "COMPLETED") {
      transfer.state = "COMPLETED";
      transfer.pendingAction = "NONE";
      recordStateChange(transfer.transactionId, "resolve_credit", "UNKNOWN", "COMPLETED");
    } else if (retryResult.status === "REJECTED") {
      executeReversal(transfer, retryResult.reasonCode);
    } else {
      transfer.pendingAction = "RETRY_CREDIT";
    }
  };

  const orderedSteps = [...scenario.steps].sort((a, b) => a.step - b.step);
  const stepOutcomes: ScenarioStepOutcome[] = [];
  const assertions: ScenarioAssertionOutcome[] = [];
  const failures: string[] = [];
  const stepTxIds = new Map<number, string>();
  let lastTransferTxId: string | null = null;

  const evaluateStepAssertions = (
    step: ScenarioStepSpec,
    state: string,
    pendingAction: string,
    reasonCode: string | null,
  ): string[] => {
    const stepFailures: string[] = [];
    if (step.expectedState !== null) {
      const ok = step.expectedState === state;
      assertions.push({
        kind: "STEP",
        label: `Step ${step.step} state`,
        expected: step.expectedState,
        actual: state,
        passed: ok,
      });
      if (!ok) {
        const msg = `Step ${step.step} expected state '${step.expectedState}' but was '${state}'`;
        stepFailures.push(msg);
        failures.push(msg);
      }
    }
    if (step.expectedPendingAction !== null) {
      const ok = step.expectedPendingAction === pendingAction;
      assertions.push({
        kind: "STEP",
        label: `Step ${step.step} pendingAction`,
        expected: step.expectedPendingAction,
        actual: pendingAction,
        passed: ok,
      });
      if (!ok) {
        const msg = `Step ${step.step} expected pendingAction '${step.expectedPendingAction}' but was '${pendingAction}'`;
        stepFailures.push(msg);
        failures.push(msg);
      }
    }
    if (step.expectedReasonCode !== null) {
      const ok = step.expectedReasonCode === reasonCode;
      assertions.push({
        kind: "STEP",
        label: `Step ${step.step} reasonCode`,
        expected: step.expectedReasonCode,
        actual: reasonCode ?? "null",
        passed: ok,
      });
      if (!ok) {
        const msg = `Step ${step.step} expected reasonCode '${step.expectedReasonCode}' but was '${reasonCode ?? "null"}'`;
        stepFailures.push(msg);
        failures.push(msg);
      }
    }
    return stepFailures;
  };

  for (const step of orderedSteps) {
    if (step.action === "ADVANCE_TIME") {
      const prevIso = currentVirtualIso();
      const requestDetails: Record<string, unknown> = { previousVirtualTime: prevIso };
      if (step.advanceBy) {
        const delta = parseIsoDurationNanos(step.advanceBy);
        if (delta === null || delta <= 0n) {
          throw new Error(`Step ${step.step} ADVANCE_TIME invalid 'advanceBy': '${step.advanceBy}'`);
        }
        virtualTimeNanos += delta;
        requestDetails.advanceBy = formatIsoDurationNanos(delta);
      } else if (step.advanceTo) {
        const nextNanos = parseIsoInstantNanos(step.advanceTo);
        if (nextNanos === null || nextNanos < virtualTimeNanos) {
          throw new Error(`Step ${step.step} ADVANCE_TIME invalid 'advanceTo': '${step.advanceTo}'`);
        }
        virtualTimeNanos = nextNanos;
        requestDetails.advanceTo = formatIsoInstantNanos(nextNanos);
      }
      const nextIso = currentVirtualIso();
      requestDetails.virtualNow = nextIso;
      requestDetails.firedScheduledEvents = 0;

      const stepId = `step-${step.step}`;
      recordStage(stepId, "advance_time");
      pushTrace({
        transactionId: stepId,
        kind: "TIME_ADVANCED",
        stage: "advance_time",
        target: "virtual-clock",
        httpMethod: null,
        requestPath: null,
        request: requestDetails,
        response: { virtualNow: nextIso, firedEvents: 0 },
        faultId: null,
        fromState: null,
        toState: null,
      });
      const stepFailures = evaluateStepAssertions(step, "ADVANCED", "NONE", null);
      stepOutcomes.push({
        step: step.step,
        action: step.action,
        transactionId: stepId,
        idempotencyKey: null,
        state: "ADVANCED",
        pendingAction: "NONE",
        reasonCode: null,
        needsManualReview: false,
        expectedState: step.expectedState,
        expectedPendingAction: step.expectedPendingAction,
        expectedReasonCode: step.expectedReasonCode,
        passed: stepFailures.length === 0,
        failures: stepFailures,
      });
      continue;
    }

    if (step.action === "TRANSFER" && step.from && step.to && step.amount && step.currency) {
      const txId = step.transactionId ?? deriveDeterministicStepId(scenario.seed, step.step);
      const idempotencyKey =
        step.idempotencyKey ?? deriveDeterministicStepId(scenario.seed, step.step);
      const reference = step.reference ?? `SCENARIO-${step.step}`;
      const amountScaled = parseFixedDecimal(step.amount);

      const existing = transfersByKey.get(idempotencyKey);
      let outcomeState: string;
      let outcomePendingAction: string;
      let outcomeReasonCode: string | null;
      let outcomeManualReview: boolean;
      let effectiveTxId = txId;

      if (existing) {
        effectiveTxId = existing.transactionId;
        const matches =
          existing.networkId === scenario.network &&
          existing.fromInst === step.from.institutionId &&
          existing.fromAccount === step.from.accountReference &&
          existing.toInst === step.to.institutionId &&
          existing.toAccount === step.to.accountReference &&
          existing.amountScaled === amountScaled &&
          existing.currency === step.currency &&
          existing.reference === reference;
        if (!matches) {
          outcomeState = "IDEMPOTENCY_CONFLICT";
          outcomePendingAction = existing.pendingAction;
          outcomeReasonCode = "IDEMPOTENCY_CONFLICT";
          outcomeManualReview = existing.needsManualReview;
        } else if (existing.state === "UNKNOWN") {
          outcomeState = "RECONCILIATION_REQUIRED";
          outcomePendingAction = existing.pendingAction;
          outcomeReasonCode = "RECONCILIATION_REQUIRED";
          outcomeManualReview = existing.needsManualReview;
        } else {
          outcomeState = existing.state;
          outcomePendingAction = existing.pendingAction;
          outcomeReasonCode = existing.reasonCode;
          outcomeManualReview = existing.needsManualReview;
        }
      } else {
        const transfer: TransferRecord = {
          transactionId: txId,
          networkId: scenario.network,
          idempotencyKey,
          fromInst: step.from.institutionId,
          fromAccount: step.from.accountReference,
          toInst: step.to.institutionId,
          toAccount: step.to.accountReference,
          amountScaled,
          amountText: step.amount,
          currency: step.currency,
          reference,
          state: "CREATED",
          pendingAction: "NONE",
          reasonCode: null,
          pendingReversalReason: null,
          needsManualReview: false,
        };
        transfersById.set(txId, transfer);
        transfersByKey.set(idempotencyKey, transfer);

        recordStageAndTransition(txId, "created", null, "CREATED");
        transfer.state = "ACCEPTED";
        recordStageAndTransition(txId, "accepted", "CREATED", "ACCEPTED");
        transfer.state = "IN_PROGRESS";
        recordStageAndTransition(txId, "debit_source", "ACCEPTED", "IN_PROGRESS");

        const debitResult = sendLeg(
          txId,
          "debit_source",
          transfer.fromInst,
          txId,
          `${txId}-debit`,
          "DEBIT",
          transfer.fromAccount,
          transfer.amountScaled,
          transfer.amountText,
          transfer.currency,
          reference,
          null,
        );
        if (debitResult.status === "REJECTED") {
          transfer.state = "REJECTED";
          transfer.reasonCode = debitResult.reasonCode;
          transfer.pendingAction = "NONE";
          recordStateChange(txId, "debit_source", "IN_PROGRESS", "REJECTED");
        } else if (debitResult.status === "TIMED_OUT") {
          transfer.state = "UNKNOWN";
          transfer.pendingAction = "NONE";
          recordStateChange(txId, "debit_source", "IN_PROGRESS", "UNKNOWN");
        } else {
          recordStage(txId, "credit_destination");
          const creditResult = sendLeg(
            txId,
            "credit_destination",
            transfer.toInst,
            txId,
            `${txId}-credit`,
            "CREDIT",
            transfer.toAccount,
            transfer.amountScaled,
            transfer.amountText,
            transfer.currency,
            reference,
            null,
          );
          if (creditResult.status === "COMPLETED") {
            transfer.state = "COMPLETED";
            transfer.pendingAction = "NONE";
            recordStateChange(txId, "credit_destination", "IN_PROGRESS", "COMPLETED");
          } else if (creditResult.status === "TIMED_OUT") {
            transfer.state = "UNKNOWN";
            transfer.pendingAction = "RETRY_CREDIT";
            recordStateChange(txId, "credit_destination", "IN_PROGRESS", "UNKNOWN");
          } else {
            transfer.state = "UNKNOWN";
            transfer.pendingAction = "REVERSE_DEBIT";
            transfer.pendingReversalReason = creditResult.reasonCode;
            recordStateChange(txId, "credit_destination", "IN_PROGRESS", "UNKNOWN");
            executeReversal(transfer, creditResult.reasonCode);
          }
        }

        outcomeState = transfer.state;
        outcomePendingAction = transfer.pendingAction;
        outcomeReasonCode = transfer.reasonCode;
        outcomeManualReview = transfer.needsManualReview;
      }

      stepTxIds.set(step.step, effectiveTxId);
      lastTransferTxId = effectiveTxId;
      const stepFailures = evaluateStepAssertions(
        step,
        outcomeState,
        outcomePendingAction,
        outcomeReasonCode,
      );
      stepOutcomes.push({
        step: step.step,
        action: step.action,
        transactionId: effectiveTxId,
        idempotencyKey,
        state: outcomeState,
        pendingAction: outcomePendingAction,
        reasonCode: outcomeReasonCode,
        needsManualReview: outcomeManualReview,
        expectedState: step.expectedState,
        expectedPendingAction: step.expectedPendingAction,
        expectedReasonCode: step.expectedReasonCode,
        passed: stepFailures.length === 0,
        failures: stepFailures,
      });
      continue;
    }

    // RESOLVE
    const targetTxId =
      step.transactionId ??
      (step.targetStep !== null
        ? stepTxIds.get(step.targetStep) ?? deriveDeterministicStepId(scenario.seed, step.targetStep)
        : lastTransferTxId);

    const transfer = targetTxId ? transfersById.get(targetTxId) : undefined;
    if (!transfer) {
      const msg = `Step ${step.step} RESOLVE references unknown transactionId '${targetTxId ?? ""}'`;
      failures.push(msg);
      assertions.push({
        kind: "STEP",
        label: `Step ${step.step} RESOLVE target`,
        expected: "known transfer",
        actual: targetTxId ?? "missing",
        passed: false,
      });
      stepOutcomes.push({
        step: step.step,
        action: step.action,
        transactionId: targetTxId ?? "",
        idempotencyKey: null,
        state: "MISSING_TRANSFER",
        pendingAction: "NONE",
        reasonCode: "TRANSFER_NOT_FOUND",
        needsManualReview: false,
        expectedState: step.expectedState,
        expectedPendingAction: step.expectedPendingAction,
        expectedReasonCode: step.expectedReasonCode,
        passed: false,
        failures: [msg],
      });
      continue;
    }

    resolveTransfer(transfer);
    const stepFailures = evaluateStepAssertions(
      step,
      transfer.state,
      transfer.pendingAction,
      transfer.reasonCode,
    );
    stepOutcomes.push({
      step: step.step,
      action: step.action,
      transactionId: transfer.transactionId,
      idempotencyKey: transfer.idempotencyKey,
      state: transfer.state,
      pendingAction: transfer.pendingAction,
      reasonCode: transfer.reasonCode,
      needsManualReview: transfer.needsManualReview,
      expectedState: step.expectedState,
      expectedPendingAction: step.expectedPendingAction,
      expectedReasonCode: step.expectedReasonCode,
      passed: stepFailures.length === 0,
      failures: stepFailures,
    });
  }

  // Build sorted balance snapshot and evaluate balance assertions
  const expectedByAccount = new Map<string, bigint>();
  for (const assertion of scenario.assertions.balances) {
    expectedByAccount.set(assertion.account.qualified, parseFixedDecimal(assertion.expectedBalance));
  }

  const actualByAccount = new Map<string, AccountState>();
  for (const [instId, ledger] of participants) {
    for (const [accRef, state] of ledger.accounts) {
      actualByAccount.set(`${instId}:${accRef}`, state);
    }
  }

  const balances: ScenarioBalanceOutcome[] = [...actualByAccount.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([qualified, state]) => {
      const expectedScaled = expectedByAccount.get(qualified);
      const passed = expectedScaled === undefined || state.balanceScaled === expectedScaled;
      return {
        account: qualified,
        currency: state.currency,
        initialBalance: formatFixedDecimal(state.initialScaled),
        actualBalance: formatFixedDecimal(state.balanceScaled),
        expectedBalance: expectedScaled !== undefined ? formatFixedDecimal(expectedScaled) : null,
        passed,
      };
    });

  for (const assertion of scenario.assertions.balances) {
    const key = assertion.account.qualified;
    const state = actualByAccount.get(key);
    if (!state) {
      const msg = `Expected balance for missing account '${key}'`;
      failures.push(msg);
      assertions.push({
        kind: "BALANCE",
        label: `Balance ${key}`,
        expected: assertion.expectedBalance,
        actual: "missing",
        passed: false,
      });
      continue;
    }
    const expectedScaled = parseFixedDecimal(assertion.expectedBalance);
    const ok = state.balanceScaled === expectedScaled;
    assertions.push({
      kind: "BALANCE",
      label: `Balance ${key}`,
      expected: assertion.expectedBalance,
      actual: formatFixedDecimal(state.balanceScaled),
      passed: ok,
    });
    if (!ok) {
      failures.push(
        `Balance assertion failed for '${key}': expected ${assertion.expectedBalance}, actual ${formatFixedDecimal(state.balanceScaled)}`,
      );
    }
  }

  for (const expected of scenario.assertions.trace.mustIncludeEvents) {
    const matched = trace.some((evt) => matchesTraceExpectation(expected, evt));
    const label = `Trace includes (${formatTraceExpectation(expected)})`;
    assertions.push({
      kind: "TRACE",
      label,
      expected: "present",
      actual: matched ? "present" : "missing",
      passed: matched,
    });
    if (!matched) {
      failures.push(`Trace assertion failed: no event matched ${formatTraceExpectation(expected)}`);
    }
  }

  return {
    scenarioName: scenario.name,
    network: scenario.network,
    seed: scenario.seed,
    startedVirtualTime,
    finalVirtualTime: currentVirtualIso(),
    passed: failures.length === 0,
    steps: stepOutcomes,
    balances,
    assertions,
    trace,
    failures,
  };
}

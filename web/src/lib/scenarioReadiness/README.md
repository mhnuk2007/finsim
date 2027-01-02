# FinSim Scenario Readiness Evaluator (experimental v0.1)

**Discussion:** [#499 — Website and Cockpit](https://github.com/mhnuk2007/finsim/discussions/499)  
**Related:** [#201 Scenario Runner](https://github.com/mhnuk2007/finsim/issues/201), [#494 proposed frontend roadmap](https://github.com/mhnuk2007/finsim/pull/494)  
**Reference baseline:** main `579c81e94453c6bb37b691fea0ee82ac8ac62a57`, checked 2 January 2027.

A small pure TypeScript preflight evaluator. It answers whether a scenario appears executable in a given environment, and whether required verification observations appear obtainable. It never executes a payment, authorizes dispatch, determines a financial outcome, or modifies the scenario runner. No runtime dependencies.

The three descriptor version strings and platform capability names are **proposals**, not existing FinSim wire contracts. Participant capability examples are based on the current Java Capability enum (ACCOUNT_DEBIT, ACCOUNT_CREDIT, STATUS_QUERY, CASH_DISPENSE, ACCOUNT_INQUIRY). A manifest is deliberately separate from the existing `finsim/scenario/v1` YAML/JSON format; this prototype validates the readiness descriptors, not the executable scenario. A trusted adapter must derive requirements from validated scenario steps and verification assertions, rather than trusting a user-supplied manifest to list every operation.

## Run locally

Use Node.js 22 (the documented FinSim workflow). From the repository root:

```sh
npm --prefix web ci
npm --prefix web exec vitest run src/lib/scenarioReadiness
```

On Windows use `npm.cmd` if PowerShell restricts `npm.ps1`. This module is pure TypeScript with no runtime dependencies and no network calls.

## Model

```mermaid
flowchart TD
    A[Validated scenario and assertions] --> B[Experimental requirements manifest]
    C[Environment descriptor at preview] --> E[Pure evaluator]
    B --> E
    D[Current observations and context] --> E
    E --> F[Execution eligibility]
    E --> G[Verification readiness]
    F --> H[Explicit Run action plus authoritative checks]
    G --> I[Explain missing evidence]
```

| Input | Purpose |
| --- | --- |
| `ScenarioRequirements` | Scenario identity, version, network, supported modes, and stable requirement IDs. Each requirement has a platform or named-participant scope, capability, and execution or verification purpose. |
| `EnvironmentCapabilities` | Independently described platform operations and participant capabilities/status; intended to be bound to the preview context. |
| `ReadinessObservations` | Current authoritative discovery status, matching context, and dynamic availability/permission observations per capability and scope. |

A context binds mode, opaque endpoint ID (no credentials), network, run identity and directory revision. By comparing context values, a reset, network switch, endpoint/mode change, or changed revision invalidates the preview. A revision is an **upstream adapter responsibility**, not an invented server field. Use a trustworthy run identity and directory revision/epoch or fail closed while unavailable. The prototype reads no clock; the adapter must supply only current observations, not stale cached data. Context equality does not prevent a change between preflight and actual dispatch. The trusted execution layer must revalidate the expected run and operation eligibility under its authoritative transaction/work-permit boundary, and authorization remains server-side.

## API

```ts
import { evaluateReadiness, validateReadinessInput } from "./src/index.js";
import type { ReadinessInput, ReadinessResult } from "./src/index.js";

function preview(input: ReadinessInput): ReadinessResult {
  return evaluateReadiness(input);
}
// At a JSON import boundary:
function previewImported(raw: unknown): ReadinessResult {
  return evaluateReadiness(raw); // includes runtime validation
}
```

The evaluator accepts JSON-compatible unknown input and returns a discriminated result. Use `validateReadinessInput` when the caller needs validated input separately. Unknown descriptor versions, malformed fields, duplicate requirement/participant IDs or duplicate capability observations are rejected. Unknown extra properties are ignored to permit nonsemantic metadata. Lists are capped at 1,000 entries and identifiers at 256 characters; enforce overall request/file size, parse depth, and YAML alias limits before calling the evaluator. It is not a parser for arbitrary JS objects or executable expressions.

The capability lookup uses a collision-safe tuple (scope, participant if applicable, capability), not concatenated identifiers. A platform capability cannot substitute for a participant capability. An advertised capability does not imply current availability.

### Result semantics

| Status | canExecute (advisory) | Meaning |
|---|---:|---|
| READY | true | Execution requirements available and no declared verification requirement known to be missing. |
| VERIFICATION_INCOMPLETE | true | Execution requirements available; one or more required verification observations are unavailable. |
| UNSUPPORTED | false | Selected mode or required execution capability not supported by the current descriptor. |
| TEMPORARILY_UNAVAILABLE | false | Discovery not current, participant suspended, observation missing/unknown/unavailable, or permission denied. The reason codes differentiate these. |
| STALE_CONTEXT | false | Manifest network, run, endpoint, mode, or revision mismatch; refresh and rebuild the preview. |
| INVALID_INPUT | false | Descriptor validation failed, with machine-readable issue codes and paths. |

`verification` is separate: AVAILABLE (all declared verification requirements appear obtainable, including when none are declared), INCOMPLETE (one or more gaps), or NOT_ASSESSED (invalid or stale context, unsupported mode or noncurrent discovery). **AVAILABLE never means PASS, Net Zero Verified, or a confirmed financial effect.** Never infer UNKNOWN resolution from balance inquiry. An actual evidence report is a separate downstream artifact. Every result has `advisory: true`.

Global checks fail closed in this order: invalid input, manifest network or context mismatch, unsupported mode, noncurrent discovery. Only then evaluate requirements in manifest order. One stable reason is emitted per failed requirement; retain simultaneous execution and verification gaps. Unsupported execution wins over temporary execution unavailability; any execution blocker prevents an advisory ready result. Verification-only failure does not block execution. The UI may still apply a local policy requiring full verification before explicit Run. Never dispatch automatically on READY.

## Representative example

The repository's [lost-credit-timeout-and-recovery.yaml](https://github.com/mhnuk2007/finsim/blob/579c81e94453c6bb37b691fea0ee82ac8ac62a57/docs/scenarios/lost-credit-timeout-and-recovery.yaml) defines a synthetic USD 50 transfer from bank-a / ACC-1 to bank-b / ACC-2, an acknowledgement-lost credit fault, and a later resolution. Expected final balances are USD 450 and USD 150. The prototype's example requirements manifest is a **manual illustrative mapping**, not an executable or automatically extracted fixture. Both banks' balance inquiries are chosen as the verification mechanism in this example; other authoritative evidence may satisfy equivalent requirements under a different adapter policy.

```json
{
  "id": "destination-balance",
  "scope": {"kind": "participant", "participantId": "bank-b"},
  "capability": "ACCOUNT_INQUIRY",
  "purpose": "verification"
}
```

If Bank B advertises ACCOUNT_CREDIT and supports its required recovery queries but does not advertise ACCOUNT_INQUIRY, the preflight fixture yields VERIFICATION_INCOMPLETE and an advisory `canExecute: true`. The reason identifies destination-balance. An actual execution would occur only after a separate explicit request and authoritative checks. The evidence report can be INCOMPLETE if the required balance evidence remains unavailable after execution.

## Fixtures and tests

- `fixtures/readiness-cases.json`: 21 complete JSON input/expected-output cases, portable across TypeScript/Java/CLI implementations after agreement on schema semantics; no runtime fixture generator needed.
- `fixtures/lost-credit-requirements.json`: illustrative manifest for discussion review.
- `evaluate.test.ts`: table-driven cases and additional adversarial/invariant tests.

Cases include ready, unsupported platform or participant capability, offline required participant capability, missing inquiry, missing verification observation, run reset, revision change, failed refetch, loading, permission denial, unknown observation, unsupported mode, network mismatch, invalid versions, duplicate inputs, no execution requirements, suspended participants and mixed blockers. Additional tests cover stale context fields, immutable inputs, malformed data, sparse arrays, denied verification, static-vs-dynamic separation, and the absence of a financial verdict.

## Proposed integration (no modifications made)

1. In #201 Phase 1, obtain validated scenario definition; map supported actions/assertions to requirements through a reviewed adapter. Keep this mapping out of React. Treat unsupported mappings explicitly.
2. In the Cockpit, derive platform/support capabilities from authoritative contracts and implementation availability; derive participant declarations from the current successful directory query, never from sample fallback.
3. Derive dynamic observations conservatively; permissions and current availability cannot be inferred solely from a declaration. On loading, failed refetch or stale data, set discoveryStatus accordingly.
4. Render the status and localized reason-code labels, with named participant and required capability. Use semantic status/alert text and keyboard-accessible controls. Keep execution and verification distinct.
5. On explicit Run, re-evaluate from current data and pass the expected context through the execution boundary. Only the authoritative backend or isolated Demo runner owns mutation, concurrency, and validation. Do not implement a server run guard based on this document alone.
6. Share fixture semantics with CLI/Java and CI before adopting any descriptor. Keep scenario exports coordinated with #317 and execution/replay semantics with #201.

This prototype does not execute or validate scenario steps, implement a readiness UI, fetch health data, expose a server endpoint, produce financial evidence, compare replay traces, or claim support for any environment. The four modes and capability vocabulary in fixtures are hypothetical; CLI/CI capabilities require explicit adapter definitions. A future production implementation needs agreed descriptor schemas, real capability observation and authorization adapters, server-side dispatch validation, fixture parity, and independent integration tests.

## Verification

- `npx vitest run src/lib/scenarioReadiness` — 37/37 tests passed locally inside `web/`.
- Focused strict `tsc --noEmit` on `index.ts`, `types.ts`, `validation.ts`, and `evaluate.ts` — passed.
- Full `web/` CI checks (`typecheck`, `test`, `build`, `e2e`) run on GitHub Actions. No backend, CLI, or Cockpit UI files are modified in this prototype.

## References

- [Discussion #499](https://github.com/mhnuk2007/finsim/discussions/499)
- [Frontend roadmap PR #494](https://github.com/mhnuk2007/finsim/pull/494)
- [Scenario Runner #201](https://github.com/mhnuk2007/finsim/issues/201)
- [Scenario sharing #317](https://github.com/mhnuk2007/finsim/issues/317)
- [Java Capability enum at reference baseline](https://github.com/mhnuk2007/finsim/blob/579c81e94453c6bb37b691fea0ee82ac8ac62a57/finsim-registry/src/main/java/io/github/mhnuk2007/finsim/registry/Capability.java)
- [Java ScenarioDefinition at reference baseline](https://github.com/mhnuk2007/finsim/blob/579c81e94453c6bb37b691fea0ee82ac8ac62a57/finsim-sim/src/main/java/io/github/mhnuk2007/finsim/sim/ScenarioDefinition.java)

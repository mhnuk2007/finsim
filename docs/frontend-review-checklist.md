# FinSim frontend review checklist

- **Status:** Proposed for community review — not an adopted policy
- **Scope:** React/TypeScript Cockpit (`web/`), shared contract integration, and the public site when affected
- **Source baseline:** `579c81e94453c6bb37b691fea0ee82ac8ac62a57` (main, checked 2 January 2027)

This checklist complements the backend review checklist proposed in [#508](https://github.com/mhnuk2007/finsim/issues/508) and the maintainer discussion in [#500](https://github.com/mhnuk2007/finsim/discussions/500). It is intended to make review evidence repeatable, not to add a second mandatory governance process. Existing contribution rules and accepted ADRs take precedence.

## How to use this checklist

Select the sections affected by the PR. Mark items **Pass**, **Fail**, **N/A** (with reason), or **Not run** (with reason). A checked box represents verified evidence, not an intention. Link the failing-before/passing-after test, fixture, screenshot, or command output. A financial correctness, authorization, unsafe dispatch, or accessibility blocker should be resolved before approval; other findings may be deferred explicitly with maintainer agreement. Do not treat an unavailable observation as a successful verification.

## 1. Scope, architecture and maintainability

- [ ] The PR addresses one agreed concern, links its issue, and identifies supported and unsupported behavior.
- [ ] Design decisions follow accepted ADRs and module boundaries; draft roadmap proposals are not treated as adopted contracts.
- [ ] Pure validation, monetary logic, state transitions and comparison functions are separate from React rendering and animations.
- [ ] Shared types, API client and query utilities are reused where appropriate; no unnecessary parallel state store or duplicate contract.
- [ ] Effects, subscriptions, pending operations and timers have correct cleanup; unmounting or remounting does not trigger unintended financial writes.
- [ ] New dependencies are justified, lockfile changes are reviewable, and no unrelated formatting or generated output is included.

## 2. Financial correctness — blocking where applicable

- [ ] Money uses exact decimal representations or currency-aware integer minor units; never floating-point arithmetic for financial calculations. For ATM calculations, use `bigint` minor units as requested in #179.
- [ ] Currency, scale, rounding, sign, zero, overflow and serialization boundaries are explicit; JSON serialization handles bigint intentionally (for instance via contract-compatible decimal strings).
- [ ] UI separates financial state, transport outcome, physical evidence, and reconciliation activity. A transport timeout, missing balance observation, or HTTP status alone never establishes a financial outcome; however, an authoritative participant response carrying a definitive rejection (such as the `422 REJECTED` compensation outcome in ADR 0002) establishes rejection of that specific leg, while `409 IDEMPOTENCY_CONFLICT` remains inconclusive regarding the original financial effect. Keep participant-leg evidence distinct from overall transfer or withdrawal state.
- [ ] UNKNOWN and manual-review states persist when authoritative evidence is inconclusive. Recovery actions reflect confirmed evidence and backend rules.
- [ ] Operation identity, idempotency scope and original payload remain stable on supported retries. Changed payload/key conflicts are not treated as successful replay.
- [ ] Duplicate deliveries, clicks, confirmations and repeated Resolve cannot create another financial effect; don't rely solely on disabling a button.
- [ ] Assert exact balances, relevant postings and full ordered cross-participant calls (including forbidden actions); an HTTP 200 or matching final balance alone is not proof.
- [ ] Conservation checks disclose currency and scope; incomplete or paginated evidence cannot be labeled globally balanced.
- [ ] ATM: requested = dispensed + unfulfilled for a verified physical outcome. Compensation is based on verified unfulfilled value. No physical redispense on recovery, duplicated cassette decrement or duplicated compensation. A confirmed dispense does not imply confirmed compensation.

## 3. Demo/Live consistency and isolation

- [ ] Shared behavior is consistent with the API where supported; unsupported Live or Demo features are explicitly labeled, not silently emulated.
- [ ] Demo and Live have distinct identity, query/cache scope, reset behavior and provenance.
- [ ] No fallback from unavailable Live data to fictional sample balances or participant IDs that could be mistaken for real observations.
- [ ] Scenario loading/preview cannot mutate balances, send requests, advance time or install faults before explicit execution.
- [ ] Scenario runs use fresh isolated state; preserve existing user's Demo balances, transfers and fault rules (per #201).
- [ ] Determinism is driven by explicit seed, virtual clock, inputs and controlled ordering; animation/wall time cannot decide financial outcomes.
- [ ] Replay comparison initializes each run independently, documents normalization and compares meaningful financial differences against the Java semantics.
- [ ] Cleanup affects only owned temporary rules/state, including after partial failure, abort, network switch or reset.

## 4. Async state and dispatch safety — blocking for mutations

- [ ] Query keys and mutation context include relevant mode, endpoint, network, run and transaction identity.
- [ ] Loading, empty, failed, stale, unavailable and successful discovery are distinct UI states; a cached result after a failed refetch isn't authoritative.
- [ ] Eligible participants/targets derive from current directory membership, ACTIVE status and needed capability. Visible choices and wire payloads agree.
- [ ] Removed, suspended or unsupported participants cannot be dispatched through stale select values, defaults or sample presets.
- [ ] Recheck authoritative state at the dispatch boundary, including after every relevant async await; frontend validation does not replace server authorization and validation.
- [ ] Old query/mutation results cannot overwrite the active selection, create unrelated notifications, or update the wrong cache entry after a mode/network/transaction switch.
- [ ] Prevent accidental duplicate submissions while keeping valid retry/recovery paths usable; use original operation identity where the contract requires.
- [ ] Scoped cleanup survives rejected/aborted async presets. No unrelated fault rule is removed.
- [ ] Reproduce with delayed promises or controlled browser fixtures, not timing-sensitive sleeps.

Regression reference: [#536](https://github.com/mhnuk2007/finsim/pull/536) required dispatch-time successful directory query status, explicit ACTIVE filtering and a failed-refetch 503 regression with scoped fault cleanup.

## 5. API and contract compatibility

- [ ] Read types match the current [OpenAPI specification](https://github.com/mhnuk2007/finsim/blob/main/contract/finsim-v1.openapi.yaml), including enums, required vs optional vs nullable fields, money and timestamps.
- [ ] Supported read values are modeled independently from narrower form capabilities. Unknown or unsupported values remain intelligible and cannot be used for invalid operations.
- [ ] Actual serialized Spring fixtures in [contract/fixtures/api-responses.json](https://github.com/mhnuk2007/finsim/blob/main/contract/fixtures/api-responses.json) compile against the client models when contracts are affected; don't mask incompatibility with unchecked assertions.
- [ ] Structured error envelopes, HTTP/network failures, malformed responses, missing evidence and incompatible capabilities are handled safely and visibly.
- [ ] Request serialization follows the documented schema; mutually exclusive commands such as clock advance accept exactly one valid choice.
- [ ] Endpoint changes are coordinated with backend, OpenAPI, API catalogue and captured contract tests. Proposed routes are not advertised as implemented.
- [ ] For new writes/guard changes, coordinate SECURITY.md and security control tests; UI guards are advisory, backend authorization is authoritative.
- [ ] Where API contract tests or live integration cannot run, mark them Not run and provide a specific follow-up.

## 6. Accessibility and interaction

- [ ] All core workflows work with keyboard alone, including selectors, tabs, dialogs, execution and recovery.
- [ ] Focus order is logical; focus is visible and restored appropriately after dialogs, route changes and action completion.
- [ ] Controls have accessible names; forms have labels, instructions, and associated errors. Icon-only and graph-node actions have meaningful names.
- [ ] Status, error, pending and recovery feedback are announced appropriately without stale or repeated narration; focus is not unexpectedly stolen.
- [ ] Financial state and safety are not conveyed by color alone; text labels explain confirmed and unknown evidence.
- [ ] Light and dark themes meet applicable WCAG contrast targets (aim for WCAG 2.2 AA; treat this as proposed review guidance).
- [ ] Topology/diagram, trace and ATM visualization have readable nonvisual textual equivalents; animation respects reduced-motion preferences and does not obscure controls.
- [ ] Mobile/narrow viewport, zoom and long labels remain usable without clipped controls, inaccessible overflow, or misleading layout.
- [ ] Use focused Testing Library semantic queries and relevant Playwright/axe checks; manual keyboard and screen-reader checks supplement automation.

## 7. Security, privacy and reliability

- [ ] All examples and fixtures are synthetic, with required provenance preserved. No real credentials, account/card numbers, personal data or secrets are included.
- [ ] Tokens, private URLs and sensitive error details are not exposed in logs, traces, screenshots, exported scenarios or user-facing errors.
- [ ] Treat imported YAML/JSON, participant responses and trace fields as untrusted; validate supported version, shape, action set and practical input limits before use.
- [ ] Avoid unsafe HTML rendering, unvalidated redirects or arbitrary executable expressions; previews are data, not scripts.
- [ ] Enforce read-only/operator guard UX; security decisions are revalidated server-side. No silent bypass introduced.
- [ ] Cap expensive rendering or parsing where needed, provide cancellation/progress for long tasks, and avoid leaking subscriptions or timers.

## 8. Regression tests and review evidence

- [ ] A bug fix includes an assertion that fails on the original behavior and passes after the fix.
- [ ] Financial changes have property-based or scenario tests proving no duplicate/lost effect (for frontend simulation, deterministic Vitest scenario tests; coordinate backend tests where relevant).
- [ ] Test happy, negative and boundary cases, loading/503, delayed responses, repeated actions, reset and context switching where affected.
- [ ] For new views, exercise representative keyboard navigation and a realistic browser workflow. Use Playwright and axe where relevant.
- [ ] Test fixtures preserve exact amounts, operation identity, complete outbound-call order and relevant journal/balance evidence.
- [ ] Review output identifies commit, environment, actual commands, pass/fail totals and unavailable checks; screenshots alone do not establish financial correctness.

### Minimum local verification

From the repository root, use the version documented by CONTRIBUTING.md (Node.js 22, JDK 21 and Docker where applicable):

```sh
npm --prefix web ci
npm --prefix web run typecheck
npm --prefix web run test
npm --prefix web run build
# For changed UI workflows, with browser prerequisites installed:
npm --prefix web run test:e2e
# For changes affecting the public website (`site/`):
npm --prefix site ci
npm --prefix site run typecheck
npm --prefix site run build
# Documentation and integrated site-to-Cockpit browser checks where applicable
# (the handoff check requires the production-style /cockpit/ builds used by site-cockpit CI):
python -W error::SyntaxWarning -m unittest scripts/test_check_docs.py
python -W error::SyntaxWarning scripts/check-docs.py
NEXT_PUBLIC_COCKPIT_URL=/cockpit/ npm --prefix site run build
VITE_BASE_PATH=/cockpit/ VITE_DEFAULT_MODE=live npm --prefix web run build
python scripts/check-docs-browser.py --cockpit web/dist
# Required by the existing PR template; Docker where integration tests need it:
./gradlew build
```

For Windows, use `npm.cmd` and `.\gradlew.bat build` if appropriate. In PowerShell, set the environment variables on separate statements before running the `site-cockpit` builds (for example, `$env:NEXT_PUBLIC_COCKPIT_URL = "/cockpit/"; npm --prefix site run build` and `$env:VITE_BASE_PATH = "/cockpit/"; $env:VITE_DEFAULT_MODE = "live"; npm --prefix web run build`). Run focused tests during development; report the full suite and actual CI results before approval. For contract, recovery or security changes, use the targeted commands in CONTRIBUTING.md as well. If local verification is blocked, explicitly report that and coordinate the remaining checks; do not claim all green based on frontend tests.

## 9. Documentation and PR handoff

- [ ] Follow the existing PR template: what changed, why, how tested, and issue reference.
- [ ] Use `Refs #...` for a partial phase; use `Closes #...` only when the issue is fully satisfied.
- [ ] All commits have required DCO sign-offs (`git commit -s`); CI passes. No skipped checks are silently treated as passed.
- [ ] Update README, roadmap/status, API catalogue, quickstart, known limitations and user documentation as applicable.
- [ ] For contract/state machine/module-boundary/locked-rule changes, follow the existing ADR process and indexing requirements.
- [ ] Distinguish available features from proposals; no claims about production readiness. Keep synthetic-data boundaries explicit.
- [ ] Review comments are resolved with evidence; remaining limitations and deferred work are visible.

## Suggested regression matrix

| Case | Required evidence |
| --- | --- |
| Debit refusal processed, acknowledgement lost (#339/#535) | Original AM04 / SOURCE; no credit or reversal; unchanged balances; correct status lookup. |
| Credit refusal processed, acknowledgement lost (#339/#535) | Original AC04 / DESTINATION; ordered debit, credit, debit-status, credit-status, one reversal; no duplicate credit; exact restored balance. Reset and reuse of old Demo ID does not reuse old evidence. |
| Custom directory, member removal and failed refetch (#351/#536) | UI selection matches eligible wire payload; delayed preset + 503 causes zero transfer dispatches; scoped temporary rule cleanup. |
| Stale recovery response (#495) | Transaction A's evidence stays under A after switching to B; no selection overwrite or unrelated toast; equivalent negative response case. |
| Scenario loading (#201 Phase 1) | Malformed/unsupported inputs yield precise errors; strict integer scalar validation rejects float/exponent/precision-loss literals while preserving 64-bit integer precision; active-network changes refresh warnings without wiping custom input; delayed file reads cannot overwrite newer edits, format changes, or fixture resets; `role="status"` announcements match visible validation state; no effect before explicit execution; keyboard navigation and built-in lost-credit reference fixture. |
| Isolated execution and replay (#201 Phases 2–3) | UNKNOWN-to-COMPLETED evidence, session preserved, independently initialized repeat runs, semantic normalized comparison aligned with Java. |
| ATM partial dispense (#179 Phase 1) | USD 200 requested, USD 80 verified dispensed, USD 120 successfully compensated, net debit USD 80; exact cassette inventory; repeated resolution not another dispense or compensation. |
| ATM uncertain compensation (#179 Phase 1) | Compensation timeout, rejection or unverifiable participant continuity: no assumption of successful credit or safe retry; UNKNOWN/manual review where appropriate. |

## Suggested paired-review workflow

1. Author provides scope, baseline commit, reproduction and test evidence.
2. Reviewer reproduces the defect or representative scenario, checks the relevant sections, and identifies missing evidence.
3. Mark each finding **Blocking**, **Non-blocking**, or **Question**, with reasons and concrete expected behavior.
4. Author supplies a focused revision and failing-before/passing-after evidence.
5. Reviewer rechecks the affected behavior and the full CI status. Approve only when blockers are resolved; final merge authority remains with the project's maintainers.

For payment recovery, significant API contract changes and other high-risk financial behavior, consider a paired backend/contract reviewer before approval.

## Review record (copy into a PR review)

```text
PR / issue:
Reviewed commit:
Environment:
Scope and affected modes:
Blocking findings:
Non-blocking findings:
Checks run and results:
Checks not run / reason:
Financial evidence / fixture:
Accessibility evidence:
Remaining limitations:
Recommendation: approve / request changes / comment
```

## References

- [Discussion #500: maintainer community](https://github.com/mhnuk2007/finsim/discussions/500)
- [Issue #508: backend checklist](https://github.com/mhnuk2007/finsim/issues/508)
- [CONTRIBUTING.md](https://github.com/mhnuk2007/finsim/blob/main/CONTRIBUTING.md)
- [PR template](https://github.com/mhnuk2007/finsim/blob/main/.github/PULL_REQUEST_TEMPLATE.md)
- [OpenAPI contract](https://github.com/mhnuk2007/finsim/blob/main/contract/finsim-v1.openapi.yaml)
- [Serialized contract fixtures](https://github.com/mhnuk2007/finsim/blob/main/contract/fixtures/api-responses.json)
- [Cockpit package scripts](https://github.com/mhnuk2007/finsim/blob/main/web/package.json)
- [PR #535](https://github.com/mhnuk2007/finsim/pull/535), [PR #536](https://github.com/mhnuk2007/finsim/pull/536)
- [#201 scenario runner](https://github.com/mhnuk2007/finsim/issues/201), [#179 ATM simulation](https://github.com/mhnuk2007/finsim/issues/179)
- [#494 proposed frontend roadmap](https://github.com/mhnuk2007/finsim/pull/494), [#427 maintainer consultation](https://github.com/mhnuk2007/finsim/issues/427)

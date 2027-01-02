# FinSim Frontend Roadmap

- **Status:** Proposed — 7-day public comment period
- **Date:** 2026-12-30
- **Comment period ends:** **2027-01-06**
- **Reviewed baseline:** [`7566091`](https://github.com/mhnuk2007/finsim/tree/75660919835f1347ecae58062834c0d03a1473f3) (includes [#492](https://github.com/mhnuk2007/finsim/pull/492) / `#322` fault precedence, [#488](https://github.com/mhnuk2007/finsim/pull/488) / `#321` exact Java PRNG restore, and [#474](https://github.com/mhnuk2007/finsim/pull/474) scope guards)
- **Related consultation:** [#450](https://github.com/mhnuk2007/finsim/issues/450) (through **2027-01-04**) · [#300](https://github.com/mhnuk2007/finsim/issues/300) (M2 tracker)
- **Pending ADR dependencies:** [ADR 0009 (#341)](https://github.com/mhnuk2007/finsim/pull/341) and [ADRs 0010–0019](#related-adrs-and-proposals) remain proposed and require decisions before enabling dependent UI controls

> **Scope note:** This document proposes sequencing and UX acceptance criteria for both the **public website (`site/`)** and **Simulation Cockpit (`web/`)**. It introduces no runtime code, contract, or deployment changes, and defers universal-sandbox repositioning of the root [README](../README.md) and [roadmap](roadmap.md) until [#450](https://github.com/mhnuk2007/finsim/issues/450) closes.

---

## 1. Start with the recovery decision

A developer should be able to run a failed payment, explain which effects actually occurred, and rerun the test in CI. Keep the public site for learning and the Cockpit for experiments. Make one scenario connect them.

### What happened in the deployed Demo

Following **Open Demo Mode** from the homepage opens a fresh synthetic Workbench. The homepage illustrates a lost `$50` reply, while the Workbench opens with a `$100` draft and four presets. After a reset between cases, running both `$50` credit failures produced:

| Observation | Credit request lost | Credit applied, reply lost |
| --- | --- | --- |
| Starting balances | `$1,000` sender, `$500` recipient | `$1,000` sender, `$500` recipient |
| At `UNKNOWN` | `$950` sender, `$500` recipient | `$950` sender, `$550` recipient |
| Current banner | `RETRY_CREDIT` | `RETRY_CREDIT` |
| Correct recovery logic | Confirm absence, then retry the credit using its original key. | Confirm the original credit. No second credit is needed. |
| Observed after Resolve | `COMPLETED` at `$950` and `$550` | `COMPLETED` at `$950` and `$550` |

Users currently see the same pending action in both cases because `pendingAction` is internal workflow state. Show **"Check the original credit"** first, reveal the decision and supporting participant response as resolution proceeds, and label an injected fault separately from what the application can prove.

### The first defect to fix

In a fresh Demo, clicking **Replay Key** before **Send** created `tx-00001` and changed both balances to `$900` and `$600`. [The handler](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/workbench/WorkbenchView.tsx#L221-L246) sends the editable form and describes success as an existing transfer. **Fix [#302](https://github.com/mhnuk2007/finsim/issues/302) before encouraging broader guided use.**

> **Release test:** A new user can explain both timeouts, recover the original transfer, identify the evidence for a single credit, and export a reproducible case. Matching final balances alone cannot establish exactly one applied effect.

### Scope of the walkthrough

The walkthrough inspected the deployed desktop site and all four Demo tabs, exercised synthetic transfers, and reviewed source, issues, and design proposals at `7566091`. Live writes, mobile devices, assistive technology, and full CI were outside the walkthrough. The targets below are proposals.

---

## 2. Public website (`site/`) — one clear starting point

The homepage already shows a useful failure, a five-step explanation, four participant languages, and a trace preview. Retain the charcoal, orange, and teal identity while shortening the path from understanding a failure to testing it.

### Recommended public navigation

| Destination | User's question | First useful action |
| --- | --- | --- |
| **Home** | What can I test? | **"Run the $50 lost-reply demo"** opens a preview with the sender, recipient, and expected observation. |
| **Quickstart** | How do I run it my way? | Choose Browser, offline Java replay, or Docker Compose. Keep distinct opening balances and prerequisites visible. |
| **Scenarios** | Which failure resembles mine? | Filter by failure, stage, and supported mode. Show setup, expected evidence, reset limits, and a fixture when available. |
| **Developers** | Am I building an app or a bank? | Separate application integration from participant implementation. Offer Spring Boot and plain HTTP examples with expected results. |
| **Roadmap** | Can I use this today? | Expand the existing interface matrix with status, limitations, owner issue, and tested revision. |
| **Community** | How can I help or teach? | Group contribution, governance, classroom labs, and research links. Keep existing URLs working. |

### Rework the first visit

- Use the current headline as the hook, followed by a specific promise: *"Find out whether a timed-out payment already credited the recipient."*
- Pair the primary action with **"Run locally"**.
- Move longer comparisons and language reference material to the relevant task pages while keeping pre-alpha and synthetic-data boundaries visible.
- On [Quickstart](../site/src/app/quickstart/page.tsx) (already offering three paths), [Demo links](../site/src/lib/site-config.ts) explicitly select the sandbox and remove inherited transaction IDs. Add an allowlisted lesson ID with a version: a link may prepare a local preview, **only an explicit Run may change state**, and lesson links must never accept a token, API origin, or executable payload.

### Keep content aligned with implementation

- Use one reviewed capability list to generate the product table, public roadmap, and contextual guidance.
- Track **Browser Demo**, **connected Cockpit**, **HTTP API**, **CLI**, and **external participant** support separately.
- Label proposals clearly and link to the source contract. A released backend endpoint is insufficient evidence of a working screen.
- Recheck [#309](https://github.com/mhnuk2007/finsim/issues/309), [#312](https://github.com/mhnuk2007/finsim/issues/312), and [#320](https://github.com/mhnuk2007/finsim/issues/320) against current acceptance criteria. Retain existing work and test remaining service-status, command execution, and real Cockpit handoff gaps before closing them.

---

## 3. Simulation Cockpit (`web/`) — make it a workspace

Preserve the current **Workbench**, **Traces**, **Fault Rules**, and **Network** links. Add navigation as supported workflows arrive. Keep one active mode, network, and run visible across screens. A project selector can wait for real project isolation.

### Proposed information architecture

| Area | What opens first | How it grows |
| --- | --- | --- |
| **Start** | A scenario picker or a blank Workbench | Resume only available sessions. Offer a fresh fixture when a Demo link has expired. |
| **Run** | Transfer form, scenario preview, and primary action | Add scenarios, assertions, card holds, and ATM flows as supported. |
| **Inspect** | Selected transfer and its evidence | Link history, trace, participant effects, journals, event deliveries, and replay differences. |
| **Configure** | Participants, rules, and virtual clock | Add snapshot lifecycle and network management behind capabilities and operator permissions. |
| **Integrate** | A command for the selected example | Add versioned fixtures, HTTP examples, adapters, and CI handoff. Label the intended execution environment. |

### Workbench layout

- **Before a run:** Show the selected lesson, involved accounts, opening values, fault scope, and expected checks. Keep custom transfer controls available. Move advanced key editing and the deliberate conflict test into an expandable section.
- **During recovery:** Put the transaction ID, current state, last confirmed effect, and next action above the topology. Keep the graph for teaching, and provide a compact table with direction, exact amount, account, and effect status without zoom or pointer input.
- **After resolution:** Keep the `UNKNOWN` step in the timeline. Show the evidence used, whether another call occurred, and whether a second financial effect applied. Keep the draft visually distinct from the selected transaction (during the walkthrough, the form reset to `$100` after tab navigation while the `$50` transaction stayed selected).
- **On small screens:** Place outcome and action first, then evidence, form, and optional graph. Use a drawer or full-screen sheet for connection and clock controls. Use searchable participants and a list alternative for large networks. Never shrink labels until the graph fits.

### A vocabulary users can trust

- Label the modes **"Browser Demo"** and **"Connected simulator"** (retaining the existing *Live API* term in help). Keep `SYNTHETIC` visible.
- Distinguish **"Retry original request"**, **"Resolve transfer"**, **"Run scenario again"**, and **"View recorded trace"** — each has different financial and reproducibility implications.

> **Design test:** A user must always know which environment a command will affect, which operation is selected, and whether the next step can create a new effect.

---

## 4. M2 first priority — safe commands

Sequence these changes before adding more controls. Source findings identify risks to test; the first replay defect was reproduced in the browser.

### Acceptance criteria for the first changes

| Work item | Evidence and proposed change | Required test |
| --- | --- | --- |
| **[#302](https://github.com/mhnuk2007/finsim/issues/302) Replay** | A submitted-key set cannot reconstruct an edited request. Capture the original key, exact body, and scope at dispatch, including lost responses. | Before Send, no request. After edits, reuse the original key and body. Cover creation (`201`), completed-transfer replay (`200`, original ID, no extra effect), lost-both-replies credit (`409 RECONCILIATION_REQUIRED`, visibly unresolved), and changed-body conflict (`409 IDEMPOTENCY_CONFLICT` using the structured code from [`TransferExceptionHandler`](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/finsim-api/src/main/java/io/github/mhnuk2007/finsim/transfer/web/TransferExceptionHandler.java#L43-L54) in the separate conflict exercise, keeping the changed-message control). Without a trusted ID, do not offer Resolve, reuse a previously selected row, generate a replacement key, or show a success toast. |
| **[#303](https://github.com/mhnuk2007/finsim/issues/303) Results** | Happy Path and Duplicate Delivery [announce success](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/workbench/WorkbenchView.tsx#L454-L467) without establishing the reported outcome. Use a shared state and reason renderer. | Force rejection and uncertainty. No success toast. Claim verified delivery only with evidence. |
| **[#304](https://github.com/mhnuk2007/finsim/issues/304) Presets** | [All four presets](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/workbench/WorkbenchView.tsx#L332-L521) can clear existing faults. Prefer isolated fixtures; otherwise detect conflicts and stop. | An unrelated rule survives success, failure, and cancellation. No implicit global clear. |
| **[#351](https://github.com/mhnuk2007/finsim/issues/351) [#352](https://github.com/mhnuk2007/finsim/issues/352) [#354](https://github.com/mhnuk2007/finsim/issues/354) Scope** | Remove fallback bank IDs on unresolved reads. Retain [#474](https://github.com/mhnuk2007/finsim/pull/474)'s scope guards. Fence the [delayed Demo operation](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/api/client.ts#L134-L147) before it changes newly reset state. | Change network, mode, origin, or run mid-request. Reset with queued work. No stale mutation or selection survives. |
| **[#353](https://github.com/mhnuk2007/finsim/issues/353) Fault data** | [`FaultsView`](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/faults/FaultsView.tsx#L289-L310) can present a failed read as empty. Coordinate with open PR [#468](https://github.com/mhnuk2007/finsim/pull/468) across the form, graph, and presets. | Pending, empty, failed, and cached-stale states are distinct. Block dependent changes until verified. |
| **[#355](https://github.com/mhnuk2007/finsim/issues/355) [#309](https://github.com/mhnuk2007/finsim/issues/309) [#362](https://github.com/mhnuk2007/finsim/issues/362) API** | [Health](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/api/client.ts#L238-L253) accepts any successful status. Validate the body, endpoint-specific response shapes, and clock command alternatives. | Slow response says *Checking*. HTML `200`, invalid payloads, and unsupported operations never appear successful. |

### Finish the fault-rule experience

- [#492](https://github.com/mhnuk2007/finsim/pull/492) (`#322`, merged on `main` at `7566091`) gives registration order real meaning. Show evaluation sequence, first-trigger policy, target, stage, remaining count, and seed scope.
- Explain that a probability miss falls through and that re-registration moves a rule to the end. Avoid inventing an editable priority.
- For [#381](https://github.com/mhnuk2007/finsim/issues/381) (revalidate after [#401](https://github.com/mhnuk2007/finsim/pull/401)), validate integer text before conversion and test unsafe, fractional, and boundary values.

> **Dependency:** Coordinate `#304` with `#353`. A stale-read guard alone cannot make a global delete safe. Retain a separate, explicit **Clear All** action for authorized operators.

---

## 5. M2 next — evidence and repeatability

A trace explains what the orchestrator saw. A participant record can establish what a bank applied. A platform journal describes its own postings. Preserve the distinctions even when all three sources agree.

### Build a transaction inspector

| Priority | Work and dependency | Completion evidence |
| --- | --- | --- |
| **1. Exact amounts** | [#307](https://github.com/mhnuk2007/finsim/issues/307), [#347](https://github.com/mhnuk2007/finsim/issues/347). Replace the [Demo number conversion](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/mocks/demoEngine.ts#L249-L255) and Workbench rounding with decimal strings and the account's own currency. | A change of `0.00000001` stays visible from account through export. Show missing and zero differently. |
| **2. Causal trace** | [#308](https://github.com/mhnuk2007/finsim/issues/308), [#315](https://github.com/mhnuk2007/finsim/issues/315), [#316](https://github.com/mhnuk2007/finsim/issues/316), [#339](https://github.com/mhnuk2007/finsim/issues/339). Preserve rejected legs, distinguish loading from absence, identify each clock, and retain the resolution path. | Immediate Resolve follows the timeout. Label the time zone consistently (the walkthrough saw `00:00Z` in the header and `05:00` in the trace). A refusal stays distinct from a missing credit. |
| **3. Delivery attempts** | [#115](https://github.com/mhnuk2007/finsim/issues/115) and PR [#333](https://github.com/mhnuk2007/finsim/pull/333). Link outbound attempts to logical legs, responses, and applied postings. | Two deliveries can mean one applied effect. Flag absent evidence and surface manual review. |
| **4. Independent reads** | [#172](https://github.com/mhnuk2007/finsim/issues/172) supplies ledger reads under [ADR 0006](adr/0006-ledger-read-api.md). [#171](https://github.com/mhnuk2007/finsim/issues/171) requires an [ADR 0009 (#341)](https://github.com/mhnuk2007/finsim/pull/341) decision and participant support. Combine in [#211](https://github.com/mhnuk2007/finsim/issues/211) only as sources become available. | Identify source, institution, account, currency, run, and observation time. Show settled, reserved, and available amounts separately. |
| **5. History** | Extend [current lookup and paging](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/traces/TracesView.tsx#L72-L76) with supported state, participant, and run filters. Address [#364](https://github.com/mhnuk2007/finsim/issues/364) with the API. | Concurrent inserts do not silently lose or repeat results. Explain limits until stable traversal exists. |

### Turn a session into a test

- **[#317](https://github.com/mhnuk2007/finsim/issues/317) — Export:** Keep [**Export JSON**](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/web/src/features/traces/TraceWaterfall.tsx#L217-L226) as a diagnostic download of a transfer and trace. Add a separate, sanitized fixture export for representable inputs (initial state, steps, fault order, seed, engine, version, and expected effects). Explain any unsupported steps. A Demo URL must identify the Demo session as well as the transaction; a missing or mismatched session must never fall back to an ID-only lookup. Keep Live history independent and leave scenario execution to `#201`.
- **[#201](https://github.com/mhnuk2007/finsim/issues/201) — Run and compare:** Preview validated `finsim/scenario/v1` YAML or JSON, show capabilities, require explicit execution, and compare normalized runs from fresh fixtures. Provide the matching CLI command. Use an existing Java runner for authoritative Java results. Disable unsupported connected execution until orchestration exists.

> **Keep four artifacts distinct:** an inspection trace, an executable fixture, a proposed recorded run under ADR 0018, and an independently evaluated financial evidence report. Never execute an import on navigation.

---

## 6. M2 operations and frontend engineering

The [API catalogue](api-catalogue.md) already supports several important workflows missing from the Cockpit client. Build them as independent features that reuse the same result and evidence components.

### Operator workflows

| Feature | Deliver next | Guardrail |
| --- | --- | --- |
| **[#210](https://github.com/mhnuk2007/finsim/issues/210) Lifecycle** | Keep the existing clock. Add status, snapshot capture, restore by ID, and baseline reset. | Show run, boot, and scope before confirmation. External bank balances are outside restore. Handle busy and incompatible responses. |
| **[#212](https://github.com/mhnuk2007/finsim/issues/212), [#367](https://github.com/mhnuk2007/finsim/issues/367) Registry** | Add create network, suspend, reactivate, and remove membership. Preserve a successful registration if joining fails. | Offer *Retry join* against the existing institution. Distinguish removal from deletion. |
| **[#213](https://github.com/mhnuk2007/finsim/issues/213) Cards** | Visualize platform holds, partial captures, void, and expiration with a virtual-time timeline. | Enforce server limits. Show remaining funds and blocked recovery. Keep proposed issuer-managed behavior separate. |
| **[#179](https://github.com/mhnuk2007/finsim/issues/179) ATM** | Show requested, dispensed, and unfulfilled amounts, dispense proof, confirmation, and compensation status. | First align ATM stages and pending actions in [#362](https://github.com/mhnuk2007/finsim/issues/362). Never infer physical success from an HTTP response. |
| **[#366](https://github.com/mhnuk2007/finsim/issues/366), [#369](https://github.com/mhnuk2007/finsim/issues/369)–[#371](https://github.com/mhnuk2007/finsim/issues/371) Scale** | Separate graph and bank identifiers. Add participant search, fit on resize, named actions, and constrained popovers. | Exercise a hub-like ID, two equally named actions, narrow screens, and large directories. Record rendering costs. |

### Keep the existing stack

- Retain **Next.js static export** for documentation (`site/`) and **React, Vite, and TypeScript** for the Cockpit (`web/`).
- Keep **TanStack Query** for server reads and **React Flow** for topology.
- Introduce a shared CSS token file, common financial terms, and tested fixture definitions.
- Defer a framework migration or monorepo restructuring until justified by measured cost.
- Extract shared transfer command handling from `WorkbenchView`. Keep draft, dispatched request, and selected historical transaction separate. Key each query by its real scope, invalidate old run and connection data on transitions, preserve global fault scope where the API is global, and cancel or discard stale callbacks before any side effect.

### Contract and access rules

- Generate or check TypeScript types against OpenAPI and validate real Spring response fixtures at runtime ([#361](https://github.com/mhnuk2007/finsim/issues/361), [#362](https://github.com/mhnuk2007/finsim/issues/362)).
- Keep business rules and permissions on the server.
- Display unsupported, disconnected, forbidden, and missing evidence distinctly.
- Redact exports, keep secrets out of URLs, and never require a cloud account for local use.
- **Connected replay run continuity:** [`TransferService`](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/finsim-api/src/main/java/io/github/mhnuk2007/finsim/transfer/TransferService.java#L190-L205) scopes idempotency lookup to the run admitted by the server. Test an external reset or restore after the last browser check but before replay admission and require zero new transfers in the new run. Keep connected replay disabled wherever the server cannot guarantee run continuity (an expected-run check under the same work permit is one option to evaluate; any server contract change requires its own review).

---

## 7. M3 — follow an order end to end

The current roadmap includes disputes, reconciliation, and replay. Expanded checkout is under consultation in [#450](https://github.com/mhnuk2007/finsim/issues/450). Its proposed sequence and ADRs `0010`–`0019` require decisions before implementation. **Keep unreleased controls out of normal navigation.**

### Separate the customer and operator experiences

The reference store owns checkout and shows the customer an order status. Its backend uses the merchant interface. The Cockpit configures experiments and inspects evidence. Apply authorization and scope at the service boundary for every read and mutation, including exports. Follow the proposed access model ([ADR 0019 (#490)](https://github.com/mhnuk2007/finsim/pull/490)). A hidden button is insufficient.

| Phase | Proposed user experience | Evidence required before expansion |
| --- | --- | --- |
| **3A — Reference integration** | Spring Boot store and Python HTTP client run a lost-reply exercise. Label store-side simulation steps. | Compare both clients on fresh fixtures. Record missing responsibilities. Keep harness notifications visibly separate. |
| **3B — Operation identity** | Navigate order, intent, attempt, transfer, and legs. Explain blocked, recoverable, and ambiguous work. | Interrupt dispatch before an ID returns. Recover the same operation or remain blocked. |
| **3C — Collection and inbox** | Inspect holds, capture, delivery attempts, one logical event, and the store's fulfilment record. | Suppress delivery and deliver twice. One collection and one fulfilment. Use pull first. Hosted checkout and webhooks follow separate decisions. |
| **3D — Returns and statements** | Show remaining return capacity, reservations, linked refunds, statement mismatches, and disputed amounts. | Competing refunds cannot exceed capacity. Reimport creates no financial effects. Show duplicate and ambiguous rows. |
| **3E — Disputes and replay** | Inspect linked adjustments, virtual deadlines, representment, arbitration, and an explicit recorded-run comparison. | Preserve original postings. Reproduce normalized effects three times and reveal an intentional divergence. |

### What the result must show

- For [**cases A and B**](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/docs/requirements/m3-application-sandbox.md#L192-L209), start at `$100` and `$20`, collect `$50` once, and refund `$15`. Show `$65` and `$55`, plus independent counts of effects and fulfilments.
- For **case F**, restored participant balances may coexist with an unresolved reversal and a `$50` hold. Block replacement work until the original outcome and release are confirmed.
- Keep **payment state** separate from **test verdict**: an expected rejection can pass; a proven contradiction fails; missing required evidence is `INCOMPLETE` absent a contradiction; an unexecuted case is `UNRUN`. Show provenance and let the evaluator determine `PASS`. Customer postings alone do not establish institutional settlement.

---

## 8. 90-day delivery sequence and release checks

Advance on passing tests and available contributor capacity. Keep the first iteration local, synthetic, and free of new infrastructure.

| Window | Primary deliverable | Decision at the checkpoint |
| --- | --- | --- |
| **Days 1–30** | Ship `#302` first. Follow with `#303` and isolate `#304`. Coordinate `#353` with PR `#468`. Test pending reads, reset, and bad Live responses. | Proceed only when an unsent replay is impossible, rejection is visible, and unrelated rules survive. |
| **Days 31–60** | Deliver the two-case lesson across website and Cockpit (`#314`, `#315`). Add exact balances, trace ordering, accessible controls, and an evidence summary. | Ask three newcomers to explain the two different decisions. Resolve all four debit and credit cases without duplicate effects. |
| **Days 61–90** | Deliver a narrow fixture export and CI handoff. Prototype scenario comparison with supported inputs. Integrate available ledger and participant reads independently. | A second engineer reruns the case unaided. A deliberate duplicate fails. Removing a required observation blocks a pass. Defer unmet dependencies. |

### Tests that protect the full journey

1. **Integrated site-to-Cockpit browser test:** Combine the exported `site/` and real built Cockpit under `/cockpit/` in an additional browser test (today's [site check](https://github.com/mhnuk2007/finsim/blob/75660919835f1347ecae58062834c0d03a1473f3/scripts/check-docs-browser.py#L90-L99) stubs `/cockpit/` and [Cockpit Playwright](../web/playwright.config.ts) runs at root). Exercise Demo from a Live default, back, reload, a stale link, and reset. Include both controls from [#317](https://github.com/mhnuk2007/finsim/issues/317): after reset, navigate back via browser history to the old `$50` entry and confirm it shows expired evidence (no selected transfer, trace, or recovery action), then open the fresh `$25` entry and verify it selects the new payment even though both IDs are `tx-00001`. Opening a link must issue no mutation.
2. **Accessibility and responsive pass:** Test [#318](https://github.com/mhnuk2007/finsim/issues/318) and [#373](https://github.com/mhnuk2007/finsim/issues/373) in both themes at `320`, `390`, `768`, and `1366` px, at `200%` zoom, and with reduced motion. Require keyboard completion, visible focus, one spoken result, graph alternatives, and selectable clipboard fallback. Include a manual screen-reader pass.
3. **Cross-engine effect parity:** Share expected effects with Java integration tests covering lost requests and replies on both legs, a rejected leg, duplicate delivery, missing evidence, and immediate resolution. Prescribe fault outcomes or use probabilities of `0` or `1` for cross-engine comparisons (PRNG streams differ across engines). Compare ordered financial effects and exact amounts, and test seeded probabilistic replay separately within each engine and version.
4. **Onboarding and performance:** Follow the [product vision](product-vision.md) target of at least three first-time users and a median of **15 minutes or less** from installed prerequisites to a verified payment. Report image downloads separately. Record p95 interaction times before setting performance budgets.

> **Proposed first PR:** Fix **Replay Key (`#302`)** in isolation — unsent, edited payload, lost response, and scope-change tests. Keep the homepage redesign, additional payment domains, and hosted workspaces out of that change.

---

## 9. Future modules (proposed / candidate)

Reuse the same account inspector, timeline, scenario controls, and evidence viewer. Add a domain when a reference application exposes a reusable need and a maintainer can demonstrate a repeatable failure.

| Status | Proposed workspace | Reference exercise |
| --- | --- | --- |
| **M4 proposed** | Wallet movements, bills, receipts, mandates, and scheduled collections | Apply `PKR 4,000` once to a `PKR 10,000` fee despite a lost receipt. Show `PKR 6,000` due. Block replacement collection while uncertain. |
| **M5 proposed** | Marketplace splits, commissions, seller obligations, and batch payouts | A `$100` sale creates `$15` commission and `$85` payable. Recover only the failed payout. Preserve the fee version on refund. |
| **M6 proposed** | Clearing positions, liquidity, queues, and finality | Show net positions of `−600`, `+300`, and `+300`. Queue on insufficient liquidity and show one finality event for each settled instruction. |
| **M7 candidate** | Message inspection and cross-language conformance | Compare two clients on the same versioned scenarios. Keep message validity separate from applied financial effects. |
| **M8 candidate** | Optional hosted projects, quotas, permissions, and retention | Two projects reuse keys and references without sharing records, faults, clocks, events, snapshots, or exports. Preserve offline use. |

---

## 10. Decisions for maintainers

- **Adopt now:** Keep the two applications (`site/`, `web/`) and one scenario vocabulary. Prioritize command safety, visible evidence, and a reproducible test. Preserve the current orange identity and improve small text, contrast, and focus before revisiting branding in [#74](https://github.com/mhnuk2007/finsim/issues/74).
- **Discuss as new work:** Add a shared capability inventory, a real site-to-Cockpit integration test, and an ordered-rule explanation for `#492` (`#322`). First check overlap with `#320`, `#314`, and `#353`. Revalidate `#352` after PR `#474` and `#381` after PR `#401` before assigning more work.
- **Hold for contract decisions:** Require accepted interfaces for merchant workflows, recorded replay, and operator permissions. Use [M3 traceability](requirements/m3-traceability.md) and the [transition plan](architecture/transition-plan.md) to decide when to expose each feature.

> **Product decision:** The first demonstration succeeds when a developer can explain why two identical timeouts require different recovery actions and give another developer a test that proves it.

---

## Related ADRs and proposals

- **Accepted:** [ADR 0001](adr/0001-resolving-unknown-transfers.md), [ADR 0002](adr/0002-atm-participant-and-partial-dispense.md), [ADR 0003](adr/0003-virtual-clock-api-and-control-guard.md), [ADR 0004](adr/0004-card-authorization-lifecycle.md), [ADR 0005](adr/0005-simulation-snapshot-reset-restore.md), [ADR 0006](adr/0006-ledger-read-api.md), [ADR 0007](adr/0007-registry-lifecycle-api.md), [ADR 0008](adr/0008-paginated-transfer-history-api.md)
- **Open proposals:** [ADR 0009 (#341)](https://github.com/mhnuk2007/finsim/pull/341), [ADR 0010 (#459)](https://github.com/mhnuk2007/finsim/pull/459), [ADR 0011 (#460)](https://github.com/mhnuk2007/finsim/pull/460), [ADR 0012 (#461)](https://github.com/mhnuk2007/finsim/pull/461), [ADR 0013 (#464)](https://github.com/mhnuk2007/finsim/pull/464), [ADR 0014 (#467)](https://github.com/mhnuk2007/finsim/pull/467), [ADR 0015 (#470)](https://github.com/mhnuk2007/finsim/pull/470), [ADR 0016 (#471)](https://github.com/mhnuk2007/finsim/pull/471), [ADR 0017 (#472)](https://github.com/mhnuk2007/finsim/pull/472), [ADR 0018 (#489)](https://github.com/mhnuk2007/finsim/pull/489), [ADR 0019 (#490)](https://github.com/mhnuk2007/finsim/pull/490)

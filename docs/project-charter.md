# FinSim Project Charter

**Open-source financial simulation platform**

*Any application. Any payment. Zero real money.*

| Document | Details |
| --- | --- |
| Version | 1.0 · Proposed for public review |
| Prepared | 2 January 2027 |
| Reviewed baseline | [`d964614`](https://github.com/mhnuk2007/finsim/commit/d9646147a52d810f8c724164d65188b54e35bd4c) |
| Current product | Pre-alpha financial network simulator |
| Long-term vision | A universal financial sandbox for developers |
| License | [Apache License 2.0](../LICENSE) |
| Stewardship | [Lead maintainer and project maintainers](../MAINTAINERS.md) |

[Purpose](#1-purpose-of-this-charter) · [Payment example](#6-problem-statement) · [Scope](#11-current-project-scope) · [Financial principles](#14-financial-correctness-principles) · [Architecture](#15-architectural-principles) · [Roadmap](#18-development-roadmap) · [Verification](#20-verification-and-quality-strategy) · [Governance](#24-governance-and-community) · [Amendments](#31-charter-maintenance-and-amendment)

## 1. Purpose of this charter

This charter explains why FinSim exists, whom it serves, how it protects financial correctness and how the community can evaluate progress. Use it to decide whether a proposed capability belongs in the project, what evidence would demonstrate its value and who owns the decision.

The [product vision](product-vision.md) describes the experience FinSim aims to provide. The [roadmap](roadmap.md) records commitments. [Governance](../GOVERNANCE.md) assigns decision authority. [Architecture Decision Records](adr/) document design choices. Adopting this charter leaves those decisions, public contracts, assignments and release schedules unchanged.

## 2. Executive summary

FinSim connects independent synthetic financial institutions through versioned HTTP/JSON contracts. A developer can route a transfer, interrupt a participant interaction, inspect the trace and investigate whether money moved. The platform combines Java, Spring Boot, Spring Modulith and PostgreSQL with a command-line interface, a browser Cockpit and sample services in several languages.

FinSim helps developers distinguish what a client saw from what each participant applied. A timeout can leave an operation unresolved even after a bank has credited an account. The engineering task is to establish the original outcome and determine a safe next action.

Start with the [Quickstart](quickstart.md). Check the [API catalogue](api-catalogue.md) and [known limitations](known-limitations.md) before relying on a particular interface or interpreting an experiment.

## 3. Background and context

A payment can cross a customer application, a merchant, a gateway and several institutions. Each service controls its own records and can fail independently. A bank may commit a debit before losing its reply. A merchant may restart between receiving payment and shipping an order. A replacement institution may answer a status query without access to its predecessor's records.

These failures are difficult to reproduce when a test controls only one endpoint. FinSim lets teams choose where to interrupt a synthetic payment, inspect the available records and repeat the experiment without involving customers or real funds.

## 4. Vision

Every developer should be able to build, test and explain financial workflows without bank credentials, live payment providers or real money. Starting a financial experiment should eventually be as straightforward as starting a local database.

The same platform should support a developer collecting a school fee, an engineer building a payment service and a researcher studying obligations between institutions. Each should be able to inspect the financial evidence relevant to their question.

## 5. Mission

Make financial infrastructure accessible through open contracts, working virtual institutions and reproducible experiments. Help developers answer three questions whenever money appears to move.

1. **What happened?**
2. **What remains uncertain?**
3. **What is safe to do next?**

## 6. Problem statement

Consider a USD 100 transfer between accounts that open at USD 1,000 and USD 500. The source debits the sender. The network receives no credit response. The application sees `UNKNOWN` in both cases below.

| Observation | Credit request lost | Credit applied, reply lost |
| --- | --- | --- |
| Sender / recipient at timeout | 900 / 500 | 900 / 600 |
| Evidence needed | Debit confirmed and original credit reliably absent | Both original legs confirmed |
| Safe forward recovery | Retry only the credit with its original key | Complete without resending either leg |
| Sender / recipient after recovery | 900 / 600 | 900 / 600 |

The same closing balances can hide different recovery paths. Verify one applied debit, one applied credit, no reversal and no new postings on a same-run replay of the completed request. Inspect the status lookups and delivery attempts to explain how the transfer reached that result.

A missing record at a replacement bank may say nothing about the original credit. When continuity is uncertain, investigate before acting. See the [shared fixtures](../contract/fixtures/adr0001-unknown-recovery-cases.json), [recovery cases](quickstart.md#recovery-cases) and [participant store identity rules](contract-v1.md#store-id).

## 7. Value proposition

FinSim gives teams a way to turn a payment failure into a test another engineer can repeat. A developer can start with a sample bank, substitute an independent implementation, choose a fault and compare the observed effects with the expected account movements. A reviewer can inspect the evidence behind a recovery decision and identify what remains unverified.

The same experiment can support a regression test, a classroom exercise or a technical evaluation. Its usefulness depends on the stated assumptions, the fidelity of the participants and the evidence collected.

## 8. Strategic objectives

1. **Access.** Keep local development and continuous integration (CI) accessible without a paid service, mandatory cloud account or real payment provider.
2. **Financial correctness.** Preserve exact amounts, balanced journals, stable identities and traceable corrections.
3. **Reproducibility.** Make initial conditions, injected failures, relevant ordering and expected effects explicit.
4. **Resilience.** Exercise lost replies, duplicate deliveries, concurrency, interrupted execution and recovery.
5. **Independent verification.** Compare participant, platform and application records according to what each can establish.
6. **Interoperability.** Support documented HTTP contracts without a mandatory SDK.
7. **Automation.** Make significant debugging workflows repeatable through scripts, APIs or the CLI.
8. **Education and research.** Connect concepts and design decisions to executable examples and evidence.
9. **Community.** Grow technical ownership through review, mentoring and accessible contribution paths.
10. **Responsible expansion.** Add domains when a concrete use case reveals a reusable financial rule, a maintainer can support it and a scenario can demonstrate correctness.

## 9. Intended users and stakeholders

| Stakeholder | What FinSim should help them do |
| --- | --- |
| Application and backend developers | Integrate a payment, handle uncertainty and protect order fulfilment |
| Payment engineers, banks and fintech teams | Connect participants and investigate authorization, routing and recovery |
| QA and platform engineers | Turn a failure into an isolated regression test and evaluate deployment recovery |
| Security engineers and operators | Examine trust boundaries, access controls, exposure and resource limits |
| Financial domain specialists | Review monetary rules, accounting effects, exceptions and reconciliation |
| Students, educators and researchers | Recreate a financial experiment and evaluate its assumptions |
| Contributors and maintainers | Develop, review, document and maintain a capability over time |
| Supporting organizations | Evaluate the project, collaborate on research or support open development |

Financial domain review, independent reproduction, accessibility testing and teaching materials are valuable contributions in their own right.

## 10. Product model

The [product vision](product-vision.md) describes three complementary levels of use. Some application-level capabilities remain proposals.

| Level | Developer controls | FinSim should supply |
| --- | --- | --- |
| Application | Orders, pricing, tax, inventory, customer experience and fulfilment | Checkout, payment status, refunds and financial events |
| Financial service | Collection, reservation and distribution policies | Transfers, holds, recovery and accounting evidence |
| Infrastructure | Institution behaviour, network design and experimental conditions | Discovery, routing, fault injection, time controls and traces |

FinSim owns the platform's financial records and decisions. Participants own their independent operations and balances. The consuming application owns its business decisions. For example, a confirmed credit can establish payment while the store still needs proof that a shipment occurred exactly once.

## 11. Current project scope

At the reviewed baseline, M1 is complete and M2 is active. The table summarizes capabilities across the project. Each interface exposes a different subset.

| Area | Available capabilities |
| --- | --- |
| Networks | Register institutions, manage membership and status, discover participants and route by declared capability |
| Payments | Orchestrate debit and credit legs, apply idempotency rules, inspect transfer history and resolve uncertain outcomes |
| Failure injection | Configure delays, timeouts, duplicate delivery, stage targeting and response loss after processing |
| Accounting | Record append-only double-entry journals, maintain balance projections and distinguish reserved and available funds |
| Card authorizations | Place platform-managed holds, capture, void, expire on virtual time and inspect historical evidence |
| ATM simulation | Exercise cassette inventory, partial dispense, physical confirmation and compensation for unfulfilled amounts |
| Lifecycle | Advance business time, capture snapshots, reset or restore supported platform state and retain run lineage |
| Developer tooling | Run CLI operations, verify participants and execute YAML/JSON scenarios with supported replay checks |
| Web | Explore topology, run transfers, inject faults and investigate recovery through the Cockpit's Demo and Live modes |

The ledger exists. Public ledger reads remain tracked in [#172](https://github.com/mhnuk2007/finsim/issues/172). Optional participant balance inquiry has a published contract with rollout tracked in [#171](https://github.com/mhnuk2007/finsim/issues/171). [#211](https://github.com/mhnuk2007/finsim/issues/211) tracks inspection of both sources in the Cockpit. A participant's book balance and the platform's ledger projection are separate observations.

## 12. Future project scope

The roadmap commits M3 to disputes and chargebacks, statement reconciliation and recorded scenario replay. These capabilities should preserve original payments, classify discrepancies and reproduce financial effects under declared conditions.

[Consultation #450](https://github.com/mhnuk2007/finsim/issues/450) proposes a merchant checkout example with durable operation identity, payment attempts, merchant event delivery, application recovery and linked refunds. The [transition plan](architecture/transition-plan.md) explains how existing transfer workflows can support the committed M3 work if checkout is deferred.

Longer-term possibilities include wallets, bill collection, recurring payments, marketplace fees and payouts, institutional settlement, financial messaging, synthetic FX and screening models, and isolated hosted workspaces. Each requires an explicit scope, dependencies, a documented level of fidelity and maintainable tests.

## 13. Scope exclusions

- **Real financial activity.** FinSim holds no real funds, processes no live instruments and connects to no live payment networks, sanctions lists, FX feeds or regulators.
- **Sensitive data.** Use synthetic identities, accounts, credentials and examples. Keep real card numbers, personal data, confidential logs and production secrets out of fixtures, screenshots, traces and reports.
- **Certification.** A successful simulation establishes only the tested behaviour under its declared conditions. Provider compatibility, regulatory compliance, production security and scheme certification require independent assessment.
- **Business policy.** The application decides whether to ship, grant access, approve an order or release inventory. A production provider adapter belongs in the consuming application.
- **Hosting.** The current sandbox does not provide user accounts, comprehensive role-based access control or tenant isolation. Follow the [security policy](../SECURITY.md) before exposing an instance.

## 14. Financial correctness principles

The [locked rules](roadmap.md#7-locked-rules) govern changes to these principles. They express the behaviour the project protects. Check implementation evidence and limitations for each scenario.

| Principle | Practical consequence |
| --- | --- |
| Exact money | Use `BigDecimal` or appropriate integer units. Declare currency, scale, rounding and serialization. Keep binary floating point out of authoritative monetary calculations. |
| Balanced accounting | Within each posted journal and currency, debit amounts must equal credit amounts. Keep the journal append-only and link corrections to their originals. |
| Conservation of value | In the ledger, `availableBalance + reservedBalance = settledBalance`. Preserve each reservation until its disposition is established. For confirmed ATM outcomes, dispensed plus unfulfilled equals requested. |
| Idempotency | Preserve the logical operation and its key within the declared scope. Count actual postings separately from delivery attempts. |
| Explicit uncertainty | Treat `UNKNOWN` as a valid transfer outcome. Investigate the original operation before repeating a financial effect. |
| Recovery | Prefer forward recovery. Establish whether a missing record is authoritative before relying on it. Preserve uncertainty when evidence is insufficient. |
| Compensation | Link adjustments to the operation they correct. Compensate only the proven shortfall. A timeout alone cannot establish how much an ATM dispensed. |
| Traceability | Connect original operations, delivery attempts, participant responses, financial effects, journals and recovery decisions. Identify gaps explicitly. |
| Disputes | Keep a dispute separate from its original payment. Any financial adjustment retains its own identity and a link to the payment. |
| Finality | Where the model defines finality, preserve the original decision and record subsequent adjustments separately. In institutional netting, positions must sum to zero per currency. |

A posted customer payment does not establish institutional settlement finality. That claim needs evidence of the corresponding obligations, settlement instructions and finality decisions.

## 15. Architectural principles

### Module ownership

Keep the Java and Spring Boot platform modular. Use Spring Modulith boundaries, public interfaces and appropriate events. A module owns its persistence. Other modules must not access its internal repositories directly. Evaluate service separation against measured technical or operational needs.

### Interfaces and participants

| Interface | Responsibility |
| --- | --- |
| `/api/v1/*` | Platform operations, orchestration and investigation |
| `/finsim/v1/*` | Independent participant operations |
| `finsim/scenario/v1` | Declarative scenario definition and supported execution |

Version the participant contract independently of the platform. Route only to declared capabilities and discover optional operations before use. Communicate through adapters. Never write directly to a participant's storage or execute uploaded code inside the FinSim API process.

### Time and reproducibility

Use virtual time for the simulated business decisions specified by the model. Use operational time for security freshness and infrastructure measurements. Keep the two distinguishable in diagnostic evidence.

Record the engine, fixture, seed, fault ordering, relevant scheduling, participant state and external responses. A seed cannot determine which of two independent HTTP requests arrives first. Test each relevant order explicitly. Browser Demo and Java execution can use different generators.

### Run identity and recovery

Retain the operation ID, original payload, idempotency key and simulation run. A key reused in another run may initiate another payment. For transfer creation, ATM withdrawal, authorization, capture and void, clients can supply `FinSim-Simulation-Run`. A mismatch returns `409 SIMULATION_RUN_ENDED` before dispatch. Without the header, clients have no expected-run check.

Reset and supported snapshot restore create new platform runs. Snapshot restore requires the original JVM boot. Neither operation rewinds external balances, idempotency records, ATM cassettes or store orders. A database restore on a replacement host is a separate exercise. Verify continuity for each participant before relying on its history.

See [simulation lifecycle](architecture/simulation-lifecycle.md), the [restore drill](restore-drill.md) and [recovery continuity work](https://github.com/mhnuk2007/finsim/issues/563).

### Compatibility and fidelity

Preserve existing integrations as the platform evolves. Before 1.0, breaking changes require an ADR and a changelog entry. Follow the versioning policy in [Governance](../GOVERNANCE.md). Describe any change to the model's fidelity explicitly in the roadmap PR.

## 16. Architecture Decision Records

The [documentation index](README.md#5-architecture-decision-records-accepted) tracks accepted ADRs. Acceptance records an architectural decision. Consult the API catalogue and implementation evidence separately for availability.

### Accepted at the reviewed baseline

| ADR | Design responsibility |
| --- | --- |
| [0001](adr/0001-resolving-unknown-transfers.md) | Recover uncertain transfers using original leg evidence and safe reversal rules |
| [0002](adr/0002-atm-participant-and-partial-dispense.md) | Verify physical dispense outcomes and compensate only the unfulfilled amount |
| [0003](adr/0003-virtual-clock-api-and-control-guard.md) | Control virtual business time and guard simulation mutations |
| [0004](adr/0004-card-authorization-lifecycle.md) | Manage platform reservations, capture, void and expiry |
| [0005](adr/0005-simulation-snapshot-reset-restore.md) | Coordinate lifecycle operations and preserve run lineage |
| [0006](adr/0006-ledger-read-api.md) | Define read-only ledger queries using composite account identity |
| [0007](adr/0007-registry-lifecycle-api.md) | Manage institution status and network membership while preserving history |
| [0008](adr/0008-paginated-transfer-history-api.md) | Provide paginated, run-scoped transfer history |
| [0009](adr/0009-optional-account-inquiry-capability.md) | Discover optional participant book balance inquiry |

### Proposals under review at the baseline

| Proposed ADR | Subject | Review |
| --- | --- | --- |
| 0010 | Durable financial operation identity and recovery | [#459](https://github.com/mhnuk2007/finsim/pull/459) |
| 0011 | Merchant payment intent and attempt lifecycle | [#460](https://github.com/mhnuk2007/finsim/pull/460) |
| 0012 | Commerce module boundaries, transaction management and repair | [#461](https://github.com/mhnuk2007/finsim/pull/461) |
| 0013 | Transactional outbox, event delivery and merchant inbox | [#464](https://github.com/mhnuk2007/finsim/pull/464) |
| 0014 | Simulation lifecycle and commerce isolation | [#467](https://github.com/mhnuk2007/finsim/pull/467) |
| 0015 | Refund and return capacity | [#470](https://github.com/mhnuk2007/finsim/pull/470) |
| 0016 | Statements and reconciliation | [#471](https://github.com/mhnuk2007/finsim/pull/471) |
| 0017 | Disputes, chargebacks and adjustments | [#472](https://github.com/mhnuk2007/finsim/pull/472) |
| 0018 | Recorded scenario replay, determinism and compatibility | [#489](https://github.com/mhnuk2007/finsim/pull/489) |
| 0019 | Sandbox identity, access control and trust boundaries | [#490](https://github.com/mhnuk2007/finsim/pull/490) |
| 0020 | Issuer-managed card authorization | [#532](https://github.com/mhnuk2007/finsim/pull/532) |

Each proposal has its own decision process. Inclusion here grants no approval. Once this review cycle concludes, use the maintained ADR index for current decisions and retire the proposal inventory in the next charter revision.

## 17. Principal project deliverables

| Component | Responsibility |
| --- | --- |
| `finsim-core` | Financial concepts, monetary rules and domain state |
| `finsim-registry` | Institution and network registry |
| `finsim-sim` | Simulation mechanisms, virtual time and scenario execution |
| `finsim-api` | Spring Boot platform API, orchestration and persistence |
| `finsim-cli` | Command-line operations, scenarios and participant verification |
| `samples/` | Java, Python, Node.js/TypeScript and Go sample banks, plus a Java ATM |
| `web/` | Interactive Simulation Cockpit |
| `site/` | Public website and documentation hub |
| `contract/` | OpenAPI definitions, schemas and shared fixtures |
| `docs/` | Decisions, specifications, guides, limitations and verification resources |

Deliverables also include the Docker Compose development environment, automated regression suites, conformance checks, upgrade and recovery exercises, and educational examples. Publish the execution conditions alongside any performance or correctness result.

## 18. Development roadmap

| Committed milestone | Primary objective | Baseline status |
| --- | --- | --- |
| M1 | Establish the network simulator, participant contract and developer tools | Complete |
| M2 | Strengthen financial correctness, accounting, lifecycle controls and operational reliability | Active |
| M3 | Deliver disputes, statement reconciliation and recorded scenario replay | Future commitment |

Use the [M2 implementation tracker](https://github.com/mhnuk2007/finsim/issues/300) for current progress. Issue counts describe work completed. Release decisions also require evidence for the applicable acceptance scenarios.

The [roadmap consultation](https://github.com/mhnuk2007/finsim/issues/450) proposes a separate expansion. The sequence below carries no delivery dates or independent approval.

| Proposed stage | Focus |
| --- | --- |
| Expanded M3 | Merchant checkout, recovery, refunds and financial evidence |
| M4 | Wallets, billing and recurring collections |
| M5 | Fees, marketplaces and payouts |
| M6 | Institutional clearing and settlement |
| M7 candidate | Interoperability and integration tooling |
| M8 candidate | Optional hosted workspaces and isolation |

The current M3 demo target mentions settlement. The proposed checkout example below ends at verified customer and merchant postings. The proposal assigns institutional finality to a separate M6 experiment. The roadmap process determines scheduling.

## 19. Reference application and proof of value

**Proposed experiment.** Use a small Spring Boot store and an independent non-JVM HTTP client against a private FinSim installation. Begin with fresh synthetic customer and merchant fixtures, one currency, no fees and no unrelated activity. Document what the store must implement with the current APIs before designing new ones.

Run the two cases independently.

1. **Lost bank reply.** A bank applies a USD 50 payment and its reply is lost. Recover the original attempt without collecting again. The store fulfils the confirmed order once.
2. **Lost merchant notification.** The payment succeeds but the store misses the notification. Retrieve the confirmed outcome. Deliver the same logical event twice as separate attempts. Check the fulfilment count after each delivery. Until merchant notifications exist, label this as a store-side test harness.

After each case, refund USD 15. Today's refund is a separate transfer with its own key referencing the captured transaction. Dedicated refund capacity management remains proposed.

| Account | Opening USD | After payment | After refund | Net change |
| --- | ---: | ---: | ---: | ---: |
| Customer | 100 | 50 | 65 | −35 |
| Merchant | 20 | 70 | 55 | +35 |
| Combined | 120 | 120 | 120 | 0 |

Check each account against its own opening balance in each evidence source. Verify one collection, one refund and their linked journals. The store must independently establish a single fulfilment. Recreate all participating fixtures and repeat in CI. These numbers are expectations for the proposed experiment.

## 20. Verification and quality strategy

### Independent questions

| Dimension | Question |
| --- | --- |
| Contract | Did each participant satisfy its declared interface? |
| Financial | Which operations changed balances, reservations and journals? |
| Recovery | Did recovery preserve the original identity and avoid unsafe effects? |
| Application | Did the application make the correct business decision exactly once where required? |
| Replay | Did the rerun preserve the required financial effects and causal relationships? |

### Recovery benchmark

The proposed [benchmark suite](https://github.com/mhnuk2007/finsim/issues/506) starts with the two credit failures in section 6. The catalogue also covers duplicate delivery, concurrent equivalent retries, restart during recovery and snapshot restoration followed by rerun.

For each case, publish the revision, execution environment, participant versions and capabilities, initial state, operation identity, fault point, ordering, expected and forbidden actions, required observations and observed results. Identify stub runs, independent participant runs and replacement-host drills separately.

### Evidence and verdicts

The proposed [financial evidence report](testing/financial-evidence-report.md) distinguishes an operation's financial outcome from the result of testing it. A correctly rejected payment can pass a verification case.

| Verdict | Meaning |
| --- | --- |
| `PASS` | Every required check is supported by evidence and passes |
| `FAIL` | An observation establishes a violation, even if other evidence is missing |
| `INCOMPLETE` | Evidence needed for verification is unavailable and no violation has been established |
| `UNRUN` | The case has not been executed |

Keep illustrative fixtures, expected results and documentation-based comparisons separate from execution results.

### Posting identity and replay

Suppose transfers A and B should each credit USD 100. Two postings for A and none for B produce the expected total and posting count. Attribution still fails. A later reversal can repair a closing balance while leaving evidence of a duplicate credit.

Where posting links are immutable, compare each posting ID and its original transfer reference before and after same-run replay. Reordering rows should preserve the result. Swapping the links should fail verification. Across independent clean runs, compare normalized effects and relationships while allowing generated IDs and wall-clock timestamps to differ.

See the [financial correctness matrix](testing/financial-correctness-matrix.md) and [posting identity examples](known-limitations.md#check-posting-identity-across-replay).

## 21. Success criteria and measurement

These are proposed evaluation targets. Record measurements, coverage gaps and the tested revision before claiming a result.

| Objective | Evidence to collect |
| --- | --- |
| Onboarding | Observe at least three first-time users. Target a median of 15 minutes or less from installed prerequisites to a verified payment. Report image download time separately. |
| Correctness and recovery | Require zero unintended duplicate financial effects in the applicable published suite. Exercise lost requests, lost replies, contention and interrupted recovery. |
| Application safety | Require zero duplicate fulfilments in applicable reference scenarios, using independent store or receiver records. |
| Interoperability | Exercise equivalent scenarios through Spring Boot and a non-JVM client. Run the same order tests with an independent test adapter and document differences. |
| Reproducibility | Have another developer recreate the environment and verify signed account movements, operation relationships and causal ordering. Identify unavailable checks. |
| Adoption and education | Record independent CI integrations, reproduced failures, teaching exercises and research replications. |
| Community continuity | Track review participation, mentoring and active ownership across technical areas. |
| Operations | Publish repeatable upgrade, recovery, restoration and resource measurements with environment details. |

Repository activity helps describe community participation. Independent use provides evidence that developers can apply FinSim to their own work.

## 22. Education and research

FinSim supports practical study of distributed systems, Java and Spring Boot, payment processing, accounting, concurrency, database consistency, idempotency, fault tolerance and reconciliation.

The [academic lab guide](academic-lab-guide.md) provides a starting point for classroom exercises, capstone projects and workshops. A useful exercise asks learners to predict both account movements before resolving a timeout, explain the evidence they used and identify what would change if the bank lost its records.

Research reports should describe the question, model fidelity, initial conditions, methodology, participants, limitations and reproducibility instructions. Distinguish simulated observations from claims about production infrastructure.

## 23. Open-source commitment

FinSim distributes its code under the [Apache License 2.0](../LICENSE). Contributors retain copyright and certify their contributions through Developer Certificate of Origin sign-off. Follow the [contribution guide](../CONTRIBUTING.md) for commit, test and review requirements.

Keep the core freely available to run locally, self-host and use in CI. Preserve documented open interfaces. Developers should be able to reproduce reference experiments without a commercial service, mandatory cloud account or proprietary SDK.

Contributions can include implementation, financial domain review, sample participants, documentation, accessibility, testing, education, infrastructure and independent reproduction. [Starter issues](good-first-issues.md) and [Discussions](https://github.com/mhnuk2007/finsim/discussions) offer entry points.

## 24. Governance and community

FinSim follows [maintainer-led governance](../GOVERNANCE.md). The [roster](../MAINTAINERS.md) records current responsibilities. All participants follow the [Code of Conduct](../CODE_OF_CONDUCT.md).

| Role | Responsibility |
| --- | --- |
| Contributor | Report issues, develop, test, document, review and support users |
| Associate maintainer | Triage and review with a sponsor during the 60-day trial, without independent merge or voting authority |
| Maintainer | Review and merge in assigned areas, mentor contributors and participate in design decisions |
| Lead maintainer | Coordinate the roadmap, resolve disagreements, administer the repository and own releases until a steering group exists |

Routine changes require maintainer approval and passing CI. Roadmap changes begin in a public issue labelled `roadmap`. Changes to participant contracts, state machines, module boundaries or locked rules require an ADR with at least seven days for public comment before approval. Governance defines who decides and how disagreements are resolved.

The [Volunteer Maintainer Program](maintainer-program.md) governs applications and mentorship. A contributor can build ownership by reproducing a defect, reviewing a fix, identifying missing regression coverage and helping others maintain that area. Keep appointment decisions in the prescribed public process and sensitive reports in their designated private channels.

## 25. Sustainability and commercial independence

Sustainable support may include sponsorship, grants, research collaboration, educational partnerships, training, integration assistance or optional managed environments. [Discussion #498](https://github.com/mhnuk2007/finsim/discussions/498) explores possibilities. This charter establishes no company, pricing, commercial service or funding agreement.

Any future commercial initiative should preserve Apache 2.0 licensing of the core, independent local use, self-hosting, open contribution and access to reproducible reference scenarios. A team should be able to keep running its own tests independently.

Sponsors receive no decision rights. Project-controlled sponsorship funds and public reporting follow [Governance](../GOVERNANCE.md). Keep commercial relationships separate from technical review, contributor recognition and volunteer appointments. Customer-requested changes to the open-source project follow the same public decision process as other contributions.

## 26. Assumptions and constraints

The project assumes that independent participants can interoperate through open contracts, that synthetic models reproduce useful classes of failure and that developers can extend the examples to their own applications. Test these assumptions through independent implementations, user observations and published experiments.

Pre-alpha interfaces may evolve. Volunteer capacity and infrastructure limit delivery and scale. Independent systems can lose state or become unavailable. Financial evidence can be incomplete even when all platform services are healthy. Scope proposed work accordingly and name the limitations of each experiment.

## 27. Risk management

The responses below guide evaluation. Some controls remain ongoing work. Verify their implementation before relying on them.

| Risk | Consequence | Response |
| --- | --- | --- |
| Duplicate or concurrent execution | Excess collection, release or compensation | Preserve operation identity, protect transaction boundaries and test competing requests against actual postings |
| Lost replies or participant history | Unsafe retries or false rejection | Check continuity, retain uncertainty where necessary and exercise replacement-host recovery |
| Incorrect or misattributed journals | Misleading balances and audit evidence | Enforce accounting invariants and reconcile each posting to its operation |
| Inconsistent snapshots or uncontrolled inputs | Irreproducible experiments | Document run lineage and recreate external fixtures independently |
| Missing evidence | False confidence in a result | Report unavailable observations and preserve proven failures |
| Shared access and resource exhaustion | Cross-user interference or service disruption | Restrict exposure, measure capacity and review limits and retention without silently deleting evidence |
| Excessive scope or concentrated ownership | Delayed delivery and maintenance gaps | Use scoped milestones, reference applications, mentoring and shared review |
| Commercial pressure or overstated results | Loss of community trust | Keep decisions public, disclose limitations and distinguish model evidence from certification |

## 28. Security, privacy and responsible use

Use private disposable environments for destructive tests, write-heavy benchmarks and failure injection. Keep credentials and confidential information out of source code, shared demos, traces and evidence exports. Review diagnostic material before publication.

Local development, private CI and shared demonstrations have different exposure risks. The hosted profile guards selected administrative and simulation-control routes. These controls do not isolate users from each other. Follow the [deployment guide](deployment-oracle-cloud.md) and report vulnerabilities privately through [SECURITY.md](../SECURITY.md).

## 29. Quality and release principles

A release review should identify the candidate revision and relevant evidence.

- Check builds, formatting, module boundaries, contracts, participant conformance and regression results.
- Exercise affected financial paths, including failures, retries, concurrency and recovery. Compare observed effects against the scenario's expected and forbidden effects.
- Verify applicable migrations, upgrades, restoration behaviour and operational limits.
- Check examples, interface availability, keyboard accessibility and published instructions.
- Report skipped checks, unresolved financial risks, fidelity limits and known defects. Evaluate their impact explicitly before the release decision.

A green CI run establishes which automated checks passed. Separate exercises may be necessary to verify external participant behaviour or infrastructure recovery.

## 30. Documentation and traceability

| Question | Primary reference |
| --- | --- |
| What can I run today? | [README](../README.md), [API catalogue](api-catalogue.md), [known limitations](known-limitations.md) |
| Why does FinSim exist and where is it going? | This charter and the [product vision](product-vision.md) |
| What has the project committed to? | [Roadmap](roadmap.md) and its locked rules |
| Who decides? | [Governance](../GOVERNANCE.md), [maintainers](../MAINTAINERS.md) and [contribution guide](../CONTRIBUTING.md) |
| Which architecture decisions apply? | [Accepted ADRs](README.md#5-architecture-decision-records-accepted) |
| What does the HTTP contract specify? | [OpenAPI](../contract/finsim-v1.openapi.yaml) and [contract guide](contract-v1.md) |
| How are financial concepts related? | [Domain model](financial-domain-model.md), [glossary](glossary.md) and [ledger architecture](architecture/ledger.md) |
| What are the deployment and reporting boundaries? | [Security policy](../SECURITY.md) and [deployment guide](deployment-oracle-cloud.md) |

Trace a significant change from the financial problem to the requirement, decision, design, implementation issue, PR, regression scenario and observed evidence. For example, link a lost-reply requirement to the decision that permits another credit attempt and to the test that detects an extra posting.

The proposed M3 [requirements](requirements/m3-application-sandbox.md), [design](design/m3-application-sandbox.md), [architecture](architecture/application-sandbox.md), [traceability matrix](requirements/m3-traceability.md) and [test strategy](testing/m3-test-strategy.md) illustrate this approach. Planned tests describe what reviewers should establish. Only executed checks provide results.

If documents disagree, check the reference responsible for the question. Verify observed behaviour against the relevant revision and reproducible tests. Report and correct discrepancies through the appropriate review process. This charter does not override specialized decisions.

## 31. Charter maintenance and amendment

Review the charter when the mission, strategic scope, financial principles, governance, open-source commitments or long-term architecture materially change. Propose amendments in a dedicated PR that identifies the affected sections, rationale and related decisions.

Use the relevant roadmap, ADR or governance procedure for any underlying change. A charter amendment cannot bypass those procedures. Maintain current completion percentages, issue assignments, contributor counts and changing implementation details in the systems that track them.

## 32. Adoption and document history

| Version | Date | Status | Change |
| --- | --- | --- | --- |
| 1.0 | 2 January 2027 | Proposed | Initial charter submitted for seven full days of public comment |

This draft carries no independent decision authority. The initial review invites public feedback for seven full days from the opening of the charter PR. After the window, record the disposition of feedback and the maintainer decision. Update this history and the [documentation index](README.md) when the status changes. The end of the comment period does not automatically adopt the charter.

---

[Website](https://finsim.mhnuk2007.tech/) · [Repository](https://github.com/mhnuk2007/finsim) · [Documentation](README.md) · [Discussions](https://github.com/mhnuk2007/finsim/discussions) · [Contributing](../CONTRIBUTING.md)

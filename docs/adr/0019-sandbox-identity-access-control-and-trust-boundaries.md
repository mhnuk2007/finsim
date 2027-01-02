# ADR 0019: Sandbox Identity, Access Control and Trust Boundaries

- **Status:** Proposed — 7-day public comment period
- **Date:** 2026-12-29
- **Deciders:** @mhnuk2007 and eligible maintainers under [Governance](../../GOVERNANCE.md)
- **Comment period ends:** 2027-01-06 (at least seven full days from PR opening on 2026-12-30)
- **Reviewed baseline:** [`04e1737`](https://github.com/mhnuk2007/finsim/tree/04e17379d7cc3c0aa1eb0cc49fa5e5f86693ad5a)
- **Delivery gate:** M3A preparation, mandatory before M3B merchant command enablement, progressively verified through M3E
- **Primary requirements:** NFR-04, NFR-05, NFR-06 and NFR-09
- **Related requirements:** FR-01–24, NFR-01–03, NFR-07–08 and NFR-10
- **Roadmap consultation:** [#450](https://github.com/mhnuk2007/finsim/issues/450)

## Context

FinSim is evolving from a synthetic financial network simulator into an application-oriented financial sandbox where developers can build, interrupt, recover and verify financial workflows without connecting to real banking infrastructure.

The proposed M3 architecture introduces new trust relationships.

An independent merchant application will create payment intents, confirm payments, inspect financial outcomes, request refunds and consume merchant events.

Operators will configure experiments, inject faults, manipulate virtual time, import statements, simulate dispute actors and initiate recorded replay.

Recovery workers will resume financial operations after interruption. Evidence collectors will independently inspect the resulting effects.

These responsibilities require different permissions, identities and access boundaries.

A merchant application must be able to verify its own payment without acquiring the ability to inspect unrelated payments, manipulate participant balances, change simulation time, override financial evidence or authorize its own chargeback correction.

Similarly, terminating a merchant session or revoking an application credential must not abandon an uncertain debit, release a protected reservation or prevent authorized financial recovery.

This ADR establishes the identity and access model governing those responsibilities.

### Current implementation

The following capabilities exist on the reviewed baseline.

| Component | Existing behaviour |
| --- | --- |
| [Security policy](../../SECURITY.md) | Synthetic-only data, local development sandbox and restricted hosted administration |
| [AdminGuardInterceptor](../../finsim-api/src/main/java/io/github/mhnuk2007/finsim/admin/internal/AdminGuardInterceptor.java) | Guards selected registry and fault-management mutations |
| `FINSIM_ADMIN_TOKEN` | Optional administrative credential for specified guarded operations |
| [Production configuration](../../finsim-api/src/main/resources/application-prod.yml) | Disables administrative, fault-injection and simulation-control mutations by default |
| [SimulationController](../../finsim-api/src/main/java/io/github/mhnuk2007/finsim/simulation/web/SimulationController.java) | Enforces existing lifecycle control restrictions |
| [OpenAPI contract](../../contract/finsim-v1.openapi.yaml) | Documents existing platform and administrative APIs |
| [Architecture rules](../../finsim-api/src/test/java/io/github/mhnuk2007/finsim/ArchitectureRulesTests.java) | Protect module boundaries and financial implementation constraints |

The existing deployment model has no general user-account or role-based access-control system.

Read-only platform routes are generally accessible under the existing deployment policy. Several financial mutations also remain accessible to clients that can reach the platform API.

The current administrative guard addresses specific platform operations. It does not establish merchant identity, application ownership, financial-resource authorization or independent evidence permissions.

The merchant and operator APIs proposed for M3 have not yet been implemented.

### Related architectural decisions

Existing accepted decisions remain authoritative within their respective scopes.

| ADR | Constraint |
| --- | --- |
| [0001](0001-resolving-unknown-transfers.md) | Preserve uncertain transfers and original financial operation identities |
| [0002](0002-atm-participant-and-partial-dispense.md) | Preserve ATM participant responsibilities and partial-dispense evidence |
| [0003](0003-virtual-clock-api-and-control-guard.md) | Preserve virtual-clock access restrictions |
| [0004](0004-card-authorization-lifecycle.md) | Preserve authorization, capture and hold responsibilities |
| [0005](0005-simulation-snapshot-reset-restore.md) | Preserve simulation lifecycle and boot-scoped restoration restrictions |
| [0006](0006-ledger-read-api.md) | Preserve scoped read-only ledger observations |
| [0007](0007-registry-lifecycle-api.md) | Preserve registry ownership and participant capabilities |
| [0008](0008-paginated-transfer-history-api.md) | Preserve run-scoped transfer history |
| [0009 — Proposed](https://github.com/mhnuk2007/finsim/pull/341) | Optional account inquiry remains observational |

The following proposals introduce additional dependencies. Their reviewed revisions are recorded for architectural traceability.

| Proposed ADR | Reviewed revision | Responsibility |
| --- | --- | --- |
| [0010](https://github.com/mhnuk2007/finsim/pull/459) | `e1a35de5` | Financial identity and safe recovery |
| [0011](https://github.com/mhnuk2007/finsim/pull/460) | `cbacd9bd` | Merchant payment objectives and attempts |
| [0012](https://github.com/mhnuk2007/finsim/pull/461) | `cd35289f` | Module ownership and transaction boundaries |
| [0013](https://github.com/mhnuk2007/finsim/pull/464) | `c9992c91` | Authorized event delivery and fulfilment |
| [0014](https://github.com/mhnuk2007/finsim/pull/467) | `a12ab8f2` | Fixture isolation and lifecycle generation |
| [0015](https://github.com/mhnuk2007/finsim/pull/470) | `76c648fb` | Refund ownership and return capacity |
| [0016](https://github.com/mhnuk2007/finsim/pull/471) | `26be708a` | Independent financial evidence and reconciliation |
| [0017](https://github.com/mhnuk2007/finsim/pull/472) | `c15ff6d3` | Dispute actors, decisions and adjustments |
| [0018](https://github.com/mhnuk2007/finsim/pull/489) | `3a8ec7b2` | Authorized recording, export and isolated replay |

Reconcile changes to these proposals before enabling their dependent capabilities.

### Problem statement

The application sandbox must answer six questions consistently.

1. Who initiated an operation?
2. Which application or service is acting?
3. Which merchant, environment and fixture does it belong to?
4. Which actions and financial resources may it access?
5. Does that authority remain valid at the point where an effect can occur?
6. What must happen to existing financial obligations when authority changes?

The answers must remain reliable across retries, process crashes, delayed requests, credential rotation, lifecycle transitions and recorded replay.

### Scope

This decision covers:

- Private local and CI application sandbox environments.
- Merchant application credentials.
- Operator and service identities.
- Resource ownership and authorization.
- Financial recovery authority.
- Fixture provisioning and lifecycle fencing.
- Event streams and merchant inbox access.
- Evidence collection and restricted diagnostics.
- Statements, reconciliation and dispute operations.
- Recording, export and replay authorization.
- Credential lifecycle and security audit evidence.
- Backward-compatible adoption.

### Exclusions

The initial M3 implementation excludes:

- Public user registration.
- Customer password management.
- Public multi-tenant SaaS hosting.
- Enterprise single sign-on.
- Social login.
- Mandatory external identity providers.
- Real customer authentication.
- Real payment credentials.
- Live financial processing.
- Production banking certification.
- Claims of PCI DSS or regulatory compliance.
- Hosted merchant checkout and outbound webhooks.

These capabilities require separate decisions if introduced later.

---

## Decision

Adopt a **private, explicitly provisioned, capability-based application sandbox with server-established identities, scoped credentials, resource ownership checks and independently authorized financial recovery**.

Use Spring Boot and Spring Security integration for the proposed protected HTTP surfaces while preserving Spring Modulith boundaries and existing platform compatibility.

Apply authorization consistently across HTTP requests, internal application services, asynchronous work, lifecycle transitions and evidence access.

The core principle is that **revoking permission to initiate financial operations must never destroy FinSim's ability to recover an already admitted financial operation**.

### Architectural invariants

| ID | Invariant |
| --- | --- |
| SI-01 | An identifier alone never grants access. |
| SI-02 | Every protected operation requires a trusted principal. |
| SI-03 | Every financial resource belongs to an established scope. |
| SI-04 | Merchant authority cannot imply operator authority. |
| SI-05 | Operator authority cannot bypass financial invariants. |
| SI-06 | Application credentials cannot directly authorize participant financial effects. |
| SI-07 | Credential rotation cannot change financial operation identity. |
| SI-08 | Credential revocation cannot silently abandon admitted financial obligations. |
| SI-09 | Stale fixture authority cannot create effects in a replacement fixture. |
| SI-10 | Virtual financial time cannot change credential validity. |
| SI-11 | A simulated actor cannot grant itself permission. |
| SI-12 | Evidence inspection cannot change financial state. |
| SI-13 | A recording cannot grant execution authority. |
| SI-14 | A missing authorization decision cannot be interpreted as approval. |
| SI-15 | Rejected authorization must create no new financial or fulfilment effect. |
| SI-16 | Security controls must preserve independent verification and financial recovery. |

---

## 1. Establish a private synthetic sandbox security model

Support three explicitly distinguished deployment profiles.

| Capability | Existing platform | Isolated M3 sandbox | Future hosted sandbox |
| --- | --- | --- | --- |
| Existing platform APIs | Existing policy | Restricted network access | Future decision |
| Merchant APIs | Disabled | Authenticated and scoped | Future decision |
| Operator APIs | Existing controls | Explicitly authorized | Future decision |
| Financial recovery | Existing engine policy | Durable service authority | Future decision |
| Shared public tenancy | Unsupported | Unsupported | Separate ADR |
| Real financial data | Prohibited | Prohibited | Prohibited under this decision |

M3 commerce capabilities remain disabled until the required identity, provisioning and lifecycle controls are available.

Enabling existing platform administration must never implicitly enable merchant or sandbox operator authentication.

A missing security configuration must disable the affected capabilities or prevent the protected deployment from becoming ready.

Existing platform-only development remains available.

---

## 2. Separate trust domains and principal types

Establish the following principal categories.

| Principal | Responsibility |
| --- | --- |
| `MERCHANT_APPLICATION` | Create and inspect authorized merchant financial operations |
| `SANDBOX_OPERATOR` | Control approved experiments and administrative workflows |
| `RECOVERY_SERVICE` | Resume admitted financial obligations |
| `EVIDENCE_COLLECTOR` | Read approved independent observations |
| `REPLAY_SERVICE` | Execute authorized recorded scenarios on isolated fixtures |
| `PROVISIONING_SERVICE` | Establish fixture resources, identities and grants |
| `FULFILMENT_SERVICE` | Process store-owned fulfilment and shipping obligations |
| `PARTICIPANT_SERVICE` | Represent an independently implemented synthetic institution |

These categories describe authority domains. A deployment may run several components inside one process while preserving distinct logical identities.

Do not claim independent execution or independent evidence merely because components have different names.

### Trust-boundary architecture

```mermaid
flowchart LR
  subgraph app["Application boundary"]
    browser["Store browser"]
    store["Spring Boot store"]
    py["Python HTTP client"]
    storedb[("Store database")]
    browser --> store
    store --> storedb
  end

  subgraph platform["FinSim platform boundary"]
    mapi["Merchant API"]
    oapi["Operator API"]
    policy["Identity and access policy"]
    commerce["Commerce module"]
    recovery["Recovery service"]
    engine["Financial engine"]
    lifecycle["Simulation lifecycle"]
    pg[("Platform PostgreSQL")]
    mapi --> policy
    oapi --> policy
    policy --> commerce
    commerce --> engine
    commerce --> lifecycle
    recovery --> commerce
    recovery --> engine
    commerce --> pg
    engine --> pg
    lifecycle --> pg
  end

  subgraph verify["Verification boundary"]
    op["Operator harness"]
    ev["Evidence collector"]
  end

  subgraph parts["Independent participants"]
    bankA["Buyer bank"]
    bankB["Merchant bank"]
  end

  store --> mapi
  py --> mapi
  op --> oapi
  engine --> bankA
  engine --> bankB
  ev -.->|"approved read-only probes"| engine
  ev -.->|"approved read-only probes"| bankA
  ev -.->|"approved read-only probes"| bankB
```

Evidence arrows represent approved observation interfaces or explicitly authorized read-only test probes.

They confer no general database privileges.

---

## 3. Establish trusted fixture provisioning

Provision each experiment through an authorized bootstrap process.

The initial implementation may use versioned configuration, Docker Compose automation and a local provisioning command.

Public registration is unnecessary.

Provisioning establishes:

- Environment identity.
- Fixture identity and revision.
- Merchant identity.
- Application identity.
- Original simulation run.
- Lifecycle generation.
- Authorized network.
- Merchant destination.
- Funding aliases.
- Currency restrictions.
- Participant capabilities.
- Principal identities.
- Credential grants.
- Evidence boundaries.
- Permitted operator actions.

The trusted manifest must exclude credential values.

### Illustrative fixture policy

```json
{
  "profileVersion": 1,
  "environmentId": "env-local-01",
  "fixtureId": "fixture-checkout-01",
  "simulationRunId": "run-001",
  "generation": 7,
  "merchantId": "merchant-01",
  "applicationId": "store-01",
  "networkId": "network-01",
  "currency": "USD",
  "merchantDestination": "merchant-account",
  "fundingAliases": [
    "buyer-a",
    "buyer-b"
  ],
  "grants": [
    "payment:create",
    "payment:confirm",
    "payment:read",
    "payment:cancel",
    "refund:create",
    "refund:read",
    "event:read"
  ],
  "provenance": "SYNTHETIC"
}
```

Validate all referenced resources and relationships before declaring readiness.

Provisioning must fail when an alias references an unavailable or unauthorized institution, account, network or fixture.

A caller cannot modify this policy through an ordinary merchant command.

Provisioning records fixture association before issuing usable access, following ADR 0014.

---

## 4. Introduce server-issued scoped application credentials

Use opaque, high-entropy bearer credentials for the initial private application sandbox.

Select this approach because M3 requires immediate revocation, explicit server-controlled scope and straightforward Java and Python integration.

Generate secrets using established secure random facilities. Use at least 256 bits of randomness for newly issued opaque secrets.

Store a credential identifier and a protected verification representation. Reveal the secret only through the authorized provisioning workflow.

Use established libraries for credential verification and secret handling.

For protected HTTP operations, accept credentials through the authorization header.

```http
Authorization: Bearer <sandbox-application-credential>
```

Do not accept credentials through:

- Query parameters.
- URLs.
- Order references.
- Idempotency keys.
- Transaction identifiers.
- User-supplied merchant headers.
- Scenario recordings.
- Imported statements.

Use TLS for credential-bearing HTTP traffic. Provide a documented local certificate setup for the reference environment. Keep credentials outside browser code and source control.

Any alternative transport requires equivalent protection and explicit review.

The HTTP credential model follows established bearer-token transport guidance ([RFC 6750](https://www.rfc-editor.org/rfc/rfc6750.html)).

### Credential record

| Field | Purpose |
| --- | --- |
| `credentialId` | Non-secret administrative reference |
| `principalId` | Stable authenticated identity |
| `credentialVerifier` | Protected secret verification material |
| `principalType` | Authorized identity category |
| `issuedAt` | Operational issuance time |
| `expiresAt` | Operational expiry |
| `revokedAt` | Revocation evidence |
| `policyVersion` | Applicable authorization revision |
| `status` | Credential lifecycle state |

Credential identifiers and financial operation identifiers remain separate.

---

## 5. Separate authentication from authorization

Authentication establishes a principal.

Authorization establishes whether that principal may perform a requested action against a particular resource in its current context.

Both are mandatory for protected surfaces.

```mermaid
flowchart TD
  req["Incoming request"] --> cred{"Credential valid?"}
  cred -->|No| u401["401 Unauthorized"]
  cred -->|Yes| principal["Establish principal"]
  principal --> perm{"Permission granted?"}
  perm -->|No| f403["403 Forbidden"]
  perm -->|Yes| vis{"Resource visible?"}
  vis -->|No| n404["404 Not found"]
  vis -->|Yes| life{"Lifecycle context valid?"}
  life -->|No| lref["Lifecycle refusal"]
  life -->|Yes| biz{"Business action eligible?"}
  biz -->|No| dref["Domain refusal"]
  biz -->|Yes| admit["Admit command"]
```

Evaluate authorization on every protected access path, including application-service calls that originate outside an HTTP request.

This follows the principle of validating permissions on every request ([OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)).

Successful authentication cannot override:

- Idempotency conflicts.
- Financial uncertainty.
- Protected reservations.
- Return-capacity restrictions.
- Lifecycle fences.
- Dispute eligibility.
- Snapshot restrictions.
- Financial evidence requirements.

---

## 6. Bind authority to trusted execution context

Preserve the identity model established by ADRs 0010 and 0014.

### Business identity

```text
S = (
    environmentId,
    merchantId,
    originalSimulationRunId
)
```

### Execution context

```text
E = (
    environmentId,
    fixtureId,
    simulationRunId,
    generation
)
```

### Access context

```text
A = (
    principalId,
    principalType,
    applicationId,
    authorizedScope,
    grantedPermissions,
    policyVersion,
    credentialId
)
```

The effective authorization decision requires all applicable contexts to agree.

Application identity constrains access. It must never silently expand the uniqueness scope of an existing payment objective.

For example, two authorized applications acting for one merchant cannot collect the same scoped order twice merely because their application IDs differ.

Explicitly define whether applications may share order inspection or event visibility. Default to application-scoped access unless a trusted grant authorizes sharing.

### Java design sketch

```java
public record FinancialScope(
        String environmentId,
        String merchantId,
        String originalSimulationRunId
) {}
```

```java
public record FixtureContext(
        String environmentId,
        String fixtureId,
        String simulationRunId,
        long generation
) {}
```

```java
public record AccessContext(
        String principalId,
        PrincipalType principalType,
        String credentialId,
        Set<Permission> permissions,
        long policyVersion
) {
    public AccessContext {
        permissions = Set.copyOf(permissions);
    }
}
```

These records illustrate separation of responsibilities. The implementation must obtain them from trusted application infrastructure.

A record constructed from caller-supplied JSON provides no authority.

---

## 7. Prevent caller-controlled impersonation

Resolve ownership from trusted credentials, grants and fixture configuration.

Reject an attempt to establish authority through an arbitrary request field.

### Illustrative merchant command

```http
POST /api/v1/commerce/payment-intents
Authorization: Bearer <merchant-credential>
Idempotency-Key: order-1001-create
Content-Type: application/json
```

```json
{
  "orderReference": "ORDER-1001",
  "money": {
    "amount": "50.00000000",
    "currency": "USD"
  },
  "captureMode": "AUTOMATIC"
}
```

The server determines the authorized merchant and destination.

The initial merchant contract must prevent the caller from independently selecting:

- Another merchant's identity.
- A different environment.
- An arbitrary settlement destination.
- A different fixture generation.
- An unrestricted source institution.
- An engine-generated transaction identity.
- A privileged simulated actor.

Where a business operation references an existing resource, resolve and verify the resource through its authorized scope.

---

## 8. Enforce resource-level authorization

Every protected resource must have an identifiable owner or approved access policy.

| Resource | Required ownership or access relationship |
| --- | --- |
| Payment intent | Authorized merchant, application and original run |
| Payment attempt | Accessible parent intent |
| Collection | Accessible payment objective |
| Refund | Authorized original collection |
| Return claim | Authorized source and permitted role |
| Event stream | Authorized merchant, application and fixture |
| Event cursor | Original authorized stream and generation |
| Statement | Registered source and authorized operator |
| Discrepancy | Authorized investigation scope |
| Dispute | Authorized case and permitted actor |
| Adjustment | Authorized linked dispute or correction |
| Recording | Authorized operator and permitted source fixture |
| Replay | Authorized execution scope and fresh target fixture |
| Evidence report | Authorized experiment, visibility policy and permitted artifacts |

Apply ownership checks to:

- Single-resource reads.
- List and search queries.
- Aggregate counts.
- Pagination.
- Command mutations.
- Idempotent receipt recovery.
- Nested references.
- Evidence links.
- Export files.
- Asynchronous job inspection.

Use scoped database queries where practical.

### Java design sketch

```java
public interface PaymentIntentQuery {

    Optional<IntentView> findVisible(
            AuthorizedMerchant merchant,
            PaymentIntentId intentId
    );
}
```

Never expose another merchant's resource and then rely on browser-side filtering.

An unauthorized list operation must not disclose foreign counts, cursor positions or financial activity.

---

## 9. Separate merchant and operator API surfaces

Use the API families previously proposed by ADRs 0011–0018.

| Surface | Purpose |
| --- | --- |
| `/api/v1/commerce/**` | Merchant financial operations |
| `/api/v1/sandbox-ops/**` | Restricted sandbox operator workflows |
| Existing `/api/v1/**` platform routes | Existing financial and simulation APIs |
| Participant `finsim/v1` routes | Independent institution contract |

Merchant credentials must never provide implicit access to existing administrative routes.

The legacy `FINSIM_ADMIN_TOKEN` must never provide implicit merchant, replay, dispute or reconciliation authority.

A protected deployment must enforce network separation so the merchant cannot bypass commerce controls by directly calling existing transfer, resolve, fault, registry, participant or lifecycle endpoints.

### Proposed permission matrix

| Operation | Merchant | Operator | Recovery | Evidence collector |
| --- | --- | --- | --- | --- |
| Create payment intent | Granted | — | — | — |
| Confirm payment | Granted | — | — | — |
| Inspect own payment | Scoped | Scoped | Original work | Approved observation |
| Request refund | Granted | — | — | — |
| Read merchant events | Scoped | Diagnostic only | — | Approved observation |
| Inject faults | — | Explicit grant | — | — |
| Advance virtual time | — | Explicit grant | — | — |
| Reset simulation | — | Lifecycle policy | — | — |
| Resolve admitted obligation | — | Request authorized repair | Bound work | — |
| Import statement | — | Explicit grant | — | — |
| Decide dispute | — | Authorized actor | — | — |
| Execute approved adjustment | — | — | Bound work | — |
| Export recording | — | Explicit grant | — | — |
| Inspect independent evidence | — | Restricted | Original work | Explicit grant |

A dash indicates that the category has no default permission.

Grant individual capabilities explicitly. Avoid treating all operators as unrestricted administrators.

---

## 10. Separate authenticated operators from simulated actors

Preserve ADR 0017's distinction between a real authenticated sandbox principal and a role being simulated within a synthetic scenario.

An operator may be authorized to simulate:

- `CLAIMANT`
- `MERCHANT`
- `REVIEWER`
- `ARBITRATOR`
- `CORRECTION_AUTHORITY`

Service-managed actions may use:

- `SCHEME_TIMER`
- `RECOVERY_WORKER`

A service role must maintain its own execution restrictions.

### Example

| Attribute | Value |
| --- | --- |
| Authenticated principal | `operator-01` |
| Simulated actor | `ARBITRATOR` |
| Action | `AWARD` |
| Dispute | `dp-1001` |
| Policy revision | `scheme-profile-v1` |
| Case version | `6` |

Persist both identities.

A single operator may exercise several simulated roles when an explicitly declared fixture permits it.

An experiment claiming independent adjudication must use distinct authorized principals and record the actual separation.

A merchant application cannot obtain arbitration authority by submitting `"actor": "ARBITRATOR"`.

---

## 11. Restrict merchant network access

The merchant's server-side application communicates with its approved FinSim interface.

The browser communicates with the store.

The store owns its order and fulfilment database independently.

```mermaid
flowchart LR
  cb["Customer browser"] --> mb["Merchant backend"]
  mb --> sdb[("Store database")]
  mb --> capi["Commerce API"]
  capi --> finsim["FinSim application"]
  finsim --> engine["Financial engine"]
  engine --> bankA["Bank A"]
  engine --> bankB["Bank B"]
  mb -.->|"denied"| bankA
  mb -.->|"denied"| bankB
  mb -.->|"denied"| oapi["Operator routes"]
  mb -.->|"denied"| pdb[("Platform database")]
```

For M3A, allow only the existing platform operations necessary for the labelled experiment.

Use an explicit route allowlist and independent operator harness.

For M3B onward, restrict the merchant to the adopted commerce contract as each capability becomes available.

The store must never receive:

- Platform database credentials.
- Participant administrative credentials.
- Fault injection credentials.
- Lifecycle administration credentials.
- Evidence-collector database privileges.
- Operator replay credentials.

Use network policy, private listeners or an authenticated gateway together with application-level authorization.

CORS configuration alone is insufficient.

---

## 12. Establish recovery-worker authority

Recovery workers require a distinct service identity and narrowly scoped authority.

Their purpose is to continue or investigate financial work that was previously admitted under valid authority.

A recovery worker may:

- Claim eligible durable work.
- Read original financial bindings.
- Inspect approved engine evidence.
- Resolve authorized uncertain operations.
- Complete previously admitted obligations.
- Repair missing local transitions and events.
- Record blocked or unavailable recovery.

A recovery worker may not:

- Create an unrelated payment.
- Change a merchant's destination.
- Replace an uncertain operation.
- Increase an approved amount.
- Override financial capacity.
- Invent a dispute decision.
- Bypass generation or ownership fencing.
- Delete financial evidence.

### Recovery authority

Bind recovery to the original obligation.

```java
public record RecoveryAuthority(
        String operationId,
        String workId,
        String workerPrincipalId,
        long leaseEpoch,
        long generation,
        long expectedVersion
) {}
```

The authority must be established by the trusted worker infrastructure and checked against current durable state.

The record itself is not a bearer credential.

### Transaction boundaries

Follow ADR 0012.

```mermaid
sequenceDiagram
  participant Worker
  participant Commerce
  participant Database
  participant Engine

  Worker->>Commerce: Authenticate service identity
  Worker->>Database: TX-B claim eligible work
  Database-->>Worker: Bound work ticket
  Worker->>Commerce: Revalidate authority and dispatch
  Commerce->>Database: Commit dispatch preparation
  Worker->>Engine: Execute or observe original operation
  Engine-->>Worker: Return evidence
  Worker->>Database: TX-C verify fences and complete
  Database-->>Worker: Completion or blocked outcome
```

Acquire applicable lifecycle authority before transactional locks. Check the current worker identity, grant, ownership epoch, scope and step at dispatch preparation and completion.

Use a dedicated execution boundary for the separately supervised process-recovery experiment required by ADR 0014.

Do not give an external test worker unrestricted application database access. Grant only the reviewed access needed by the chosen recovery implementation.

---

## 13. Protect event delivery and merchant inbox access

Apply ADR 0013 and ADR 0014 to event authorization.

Bind each event stream to:

- Environment.
- Fixture.
- Merchant.
- Application.
- Original simulation run.
- Generation.
- Stream identity.

Bind cursors to their authorized stream and query semantics.

Authenticate and authorize every polling request.

A cursor by itself provides no access.

| Condition | Required behaviour |
| --- | --- |
| Valid credential and matching stream | Return authorized page |
| Missing credential | `401 UNAUTHORIZED` |
| Missing event permission | `403 FORBIDDEN` |
| Foreign or concealed stream | `404 NOT_FOUND` |
| Authorized obsolete generation | `409 STALE_GENERATION` |
| Expired cursor in valid scope | `410 CURSOR_EXPIRED` |

Use trusted server-side cursor state or established integrity-protection libraries.

Do not embed sensitive business data in exposed cursor representations.

When credentials rotate, an authorized replacement principal may continue the same durable consumer checkpoint only when it retains the required consumer identity and scope.

Credential rotation must not reset event position or erase already processed receipts.

Apply the same authorization policy to event resynchronization and inventory scans.

---

## 14. Protect financial evidence and reconciliation

Preserve the distinction between financial execution and financial observation.

An evidence collector receives limited read-only authority under a registered evidence plan.

It must have no authority to change the system to make a test pass.

### Evidence visibility

| Audience | Permitted evidence |
| --- | --- |
| Merchant | Own payment, refund and permitted collection summaries |
| Operator | Authorized experiment and investigation evidence |
| Reconciliation reviewer | Registered statements, comparisons and case evidence |
| Recovery worker | Evidence required for its bound obligation |
| Independent evaluator | Approved observations and immutable artifacts |
| Public documentation | Sanitized examples and approved reports |

Restrict raw participant observations, unrelated journal entries, operator annotations and application credentials.

Use separate read-only database roles for explicitly approved direct test probes.

Prove the absence of write permission through integration tests.

### Statement operations

Separate the following permissions.

- `statement:import`
- `statement:read`
- `comparison:execute`
- `comparison:read`
- `discrepancy:review`

Require authorization against the registered statement source, account, profile and permitted environment.

A reconciliation reviewer may append an investigation outcome. That authority cannot change a posting, grant return capacity or approve an unrelated financial correction.

Removing access to a statement does not clear its pending reconciliation restriction.

---

## 15. Protect recording, import, export and replay

Apply ADR 0018 independently to each recording operation.

| Permission | Capability |
| --- | --- |
| `recording:create` | Start authorized observation |
| `recording:seal` | Finalize an eligible recording |
| `recording:read` | Inspect permitted recording metadata |
| `recording:export` | Produce a sanitized export |
| `recording:import` | Validate and register a portable bundle |
| `replay:execute` | Start an approved isolated replay |
| `replay:read` | Inspect execution and permitted results |
| `replay:cancel` | Request safe cancellation |
| `evidence:read` | Access authorized supporting artifacts |

Importing a recording does not authorize execution.

A recording must never carry reusable credentials from its original environment.

```mermaid
flowchart TD
  src["Source fixture"] --> rec["Authorized recording"]
  rec --> sanitize["Sanitize and seal"]
  sanitize --> bundle["Portable bundle"]
  bundle --> valid{"Valid and compatible?"}
  valid -->|No| reject["Reject or retain for inspection"]
  valid -->|Yes| auth{"Execution authorized?"}
  auth -->|No| deny["Deny execution"]
  auth -->|Yes| fresh["Provision fresh fixture"]
  fresh --> issue["Issue target authority"]
  issue --> run["Execute controlled scenario"]
  run --> ev["Collect independent evidence"]
```

The target provisioning authority establishes new credentials, resource mappings and execution boundaries.

Treat source identifiers as historical relationships.

Reject source credentials, arbitrary network destinations, executable content, unauthorized evidence references and unapproved adapters.

A replay service cannot reuse a recording to access the original financial environment.

---

## 16. Define credential issuance, rotation, expiry and revocation

Support an explicit credential lifecycle.

```mermaid
stateDiagram-v2
  [*] --> ISSUED
  ISSUED --> ACTIVE
  ACTIVE --> RETIRING
  ACTIVE --> EXPIRED
  ACTIVE --> REVOKED
  RETIRING --> EXPIRED
  RETIRING --> REVOKED
  EXPIRED --> [*]
  REVOKED --> [*]
```

### Issuance

Issue credentials only after the principal, fixture and permissions have been established.

Expose newly issued secrets through a protected provisioning channel.

### Rotation

Permit a controlled overlap between old and replacement credentials when required for an orderly transition.

Both credentials must resolve to the correct principal and authorized scope.

A rotating credential must never establish a second payment objective.

### Expiry

Use operational time.

Reject an expired credential even when the virtual financial clock is paused.

### Revocation

Once a revocation commits, prevent subsequent credential use from establishing new authority.

Coordinate authorization-sensitive command admission with mutable credential and grant state.

If a command was durably admitted before revocation, preserve its financial identity and recovery obligations under §19.

Do not claim that revocation can retract an already dispatched participant request.

Reconcile uncertain outcomes using their original identities.

### Authorization caching

An authorization cache must not extend access beyond expiry or committed revocation.

For the initial M3 implementation, prefer authoritative server-side credential and grant checks for protected financial commands.

Introduce caching only after its invalidation and consistency semantics are verified.

---

## 17. Reject obsolete fixture authority

Follow ADR 0014's fixture lifecycle.

A credential tied to one fixture cannot automatically become valid for its replacement.

```mermaid
sequenceDiagram
  participant Merchant
  participant Commerce
  participant Policy as Access policy
  participant Lifecycle

  Note over Lifecycle: Original fixture retired, replacement generation 8
  Merchant->>Commerce: Authenticate original credential
  Commerce->>Policy: Verify pinned context
  Policy-->>Commerce: Generation 7 active
  Commerce->>Lifecycle: Admit authorized command
  Merchant->>Commerce: Delayed command from generation 7
  Commerce->>Lifecycle: Verify original context
  Lifecycle-->>Commerce: Obsolete generation
  Commerce-->>Merchant: Refuse stale authority
```

When a fixture is replaced:

- Preserve historical financial records.
- Prevent old workers from completing into the new fixture.
- Invalidate old execution authority.
- Reject stale event-consumption authority.
- Prevent stale fulfilment jobs from dispatching.
- Preserve authorized historical inspection separately.
- Require fresh execution credentials for the replacement.

Revoked or expired credentials receive authentication refusal. An otherwise valid credential seeking an obsolete authorized execution context receives the applicable lifecycle refusal.

Never disclose historical context to an unauthorized caller.

---

## 18. Keep financial and security clocks separate

FinSim exposes virtual time so developers can test authorization expiry, dispute deadlines and other financial events.

Security freshness must remain independent.

| Operation | Time source |
| --- | --- |
| Authorization expiry | Virtual financial time |
| Dispute response deadline | Virtual financial time |
| Financial occurrence timestamp | Virtual financial time |
| Scenario clock advancement | Virtual financial time |
| Credential expiry | Operational time |
| Credential revocation | Operational time |
| Worker lease expiry | Operational time |
| HTTP timeout | Operational time |
| Rate limiting | Operational time |
| Security audit observation | Operational time |

### Worked example

An application credential expires after one operational hour.

The operator advances the virtual simulation clock by 30 days.

Expected behaviour:

- Eligible synthetic authorizations expire.
- Applicable dispute deadlines become due.
- The application credential retains its original operational expiry.
- Recovery-worker ownership remains governed by operational leases.

Pausing the financial clock must not suspend credential expiry or revocation.

Use dedicated time abstractions with explicit responsibilities.

```java
public interface SecurityTime {
    Instant now();
}
```

The implementation must never inject FinSim's adjustable simulation clock into credential verification.

---

## 19. Preserve financial identity independently of credentials

This is a mandatory financial safety rule.

Credentials authorize actions. Financial operation identities establish the durable obligations created by those actions.

Once a command has been admitted, preserve its original financial identity independently of the credential's subsequent lifecycle.

### Worked example A — Revocation during uncertain capture

1. Merchant application authenticates successfully.
2. It confirms a payment of USD 50.
3. Commerce commits the command, attempt and operation binding.
4. The engine submits the original financial operation.
5. The buyer is debited.
6. The destination acknowledgement is lost.
7. The merchant credential is revoked.
8. The recovery worker inspects the original transaction.
9. The engine establishes the original outcome.
10. Commerce records the resulting authorized financial facts.

Expected outcome:

| Assertion | Expected result |
| --- | --- |
| New requests under revoked credential | Rejected |
| Existing payment identity | Preserved |
| Original debit | At most one applied debit |
| Replacement payment | Prohibited while unresolved |
| Protected reservation | Retained until eligible release |
| Recovery authority | Independently verified |
| Merchant inspection under revoked credential | Denied |
| Authorized replacement credential inspection | Allowed within approved scope |

### Worked example B — Rotation after a lost HTTP response

An application creates a payment using credential A and command key `order-1001-create`.

FinSim commits the payment intent, but the response is lost.

The operator rotates credential A to credential B.

The application retries the original command under credential B.

If B is authorized for the same objective and command scope, return the original receipt.

Do not create a second payment intent.

Do not use the credential identifier as part of financial idempotency uniqueness.

### Worked example C — Revocation before financial dispatch

A command has been admitted but has not yet reached its first irreversible financial boundary.

A security incident suspends the application.

Prevent unapproved new dispatch where possible. Establish whether dispatch was already permitted or may have occurred.

Preserve the admitted operation and enter an explicit recovery or review path.

Credential revocation alone cannot prove that no financial effect occurred.

### Worked example D — Revoked recovery worker

If the recovery worker itself loses authority:

- Prevent fresh dispatch under that worker.
- Preserve its original operation and durable work.
- Fence stale completion.
- Allow an authorized replacement worker to inspect the original evidence.
- Resume only under the applicable financial safety guarantees.
- Block and investigate if no authorized replacement is available.

Distinguish revocation of the initiating merchant credential from suspension of the entire fixture or recovery service.

Neither condition automatically authorizes a replacement transaction.

---

## 20. Define consistent authorization and error behaviour

Preserve existing platform error semantics.

Use the following proposed classifications for protected M3 interfaces.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Malformed or unsupported request |
| 401 | `UNAUTHORIZED` | Missing, invalid, expired or revoked credential |
| 403 | `FORBIDDEN` | Authenticated principal lacks permission |
| 403 | `ADMIN_DISABLED` | Existing disabled administrative capability |
| 403 | `SIMULATION_CONTROL_DISABLED` | Existing simulation-control restriction |
| 404 | `NOT_FOUND` | Unknown or concealed resource |
| 409 | `STALE_GENERATION` | Obsolete authorized execution context |
| 409 | `FIXTURE_QUARANTINED` | Fixture execution suspended |
| 409 | `COMMERCE_LIFECYCLE_BLOCKED` | Unsupported attached-fixture lifecycle operation |
| 409 | `RECOVERY_CONTEXT_UNAVAILABLE` | Original recovery authority cannot be established |
| 410 | `CURSOR_EXPIRED` | Expired cursor within authorized current scope |
| 413 | Applicable documented limit | Request exceeds permitted size |
| 429 | Proposed admission-limit error | Operational admission limit reached |
| 503 | `FIXTURE_NOT_READY` | Required fixture dependency unavailable |
| 503 | Proposed `AUTHORIZATION_UNAVAILABLE` | Required authorization service unavailable |

Preserve domain-specific errors established by other ADRs.

A temporary failure to establish permissions must not be interpreted as an invalid credential or a successful authorization.

Resolve access before disclosing resource history, merchant ownership or lifecycle details.

### Illustrative response

```json
{
  "code": "FORBIDDEN",
  "message": "The requested operation is unavailable to this principal.",
  "retryable": false,
  "correlationId": "corr-1001"
}
```

Finalize the response envelope and credential challenges through OpenAPI review.

Never include:

- Credential values.
- Expected secret values.
- Another merchant's identifiers.
- Internal authentication stack traces.
- Database queries.
- Sensitive policy implementation details.

A client receiving a timeout or infrastructure error must inspect the original operation according to ADR 0010 whenever command admission may have occurred.

---

## 21. Establish security audit and sensitive-data requirements

Record security-relevant decisions with sufficient evidence for investigation.

### Auditable events

- Principal provisioning.
- Credential issuance.
- Credential rotation.
- Credential revocation.
- Permission changes.
- Rejected financial commands.
- Cross-scope access refusals.
- Operator lifecycle actions.
- Statement imports.
- Dispute decisions.
- Adjustment authorization.
- Recording export.
- Replay execution.
- Recovery authority changes.
- Evidence access.
- Fixture retirement.

### Illustrative audit record

```json
{
  "auditId": "audit-1001",
  "principalId": "operator-01",
  "principalType": "SANDBOX_OPERATOR",
  "simulatedActor": "ARBITRATOR",
  "action": "DISPUTE_DECISION",
  "resourceType": "DISPUTE",
  "resourceId": "dp-1001",
  "environmentId": "env-local-01",
  "fixtureId": "fixture-checkout-01",
  "simulationRunId": "run-001",
  "generation": 7,
  "policyVersion": 3,
  "outcome": "ALLOWED",
  "correlationId": "corr-1001",
  "observedAt": "2026-12-29T12:00:00Z"
}
```

Store admitted financial and privileged action attribution atomically within the applicable local transaction or through an equivalent durable audit record.

Keep denied-access telemetry separate from financial journals.

Failure to persist mandatory authorization evidence must prevent the affected privileged admission. A previously dispatched financial obligation must remain recoverable even when the audit reporting subsystem is unavailable.

### Sensitive-data restrictions

Exclude the following from application logs, traces, recordings, evidence exports, CI artifacts and merchant-visible diagnostics.

- Bearer credentials.
- Authentication cookies.
- Database passwords.
- Credential verifiers.
- Unredacted idempotency keys.
- Real account information.
- Real personal data.
- Private configuration secrets.
- Operational connection strings.
- Unrelated financial history.

Use synthetic secret markers to test redaction.

Keep audit records access-restricted and append-only under the owning application policy.

Never treat ordinary application logs as authoritative proof of a financial outcome.

---

## 22. Require negative authorization tests and staged adoption

Every protected capability requires positive and negative verification.

A successful happy-path request demonstrates only the permitted case.

Test missing authority, obsolete context, resource substitution, credential rotation, delayed execution and independent recovery.

### Implementation gates

| Phase | Required access-control capability |
| --- | --- |
| M3A | Private fixture, restricted store connectivity, separated operator harness and synthetic-only data |
| Before M3B | Credential provisioning, merchant scope, resource authorization, generation binding, recovery authority and negative tests |
| M3B | Command identity, authorized retries, stale worker fencing and revocation races |
| M3C | Event-stream ownership, cursor authorization, inbox recovery and fulfilment restrictions |
| M3D | Refund ownership, statement permissions, evidence access and dispute admission |
| M3E | Simulated actors, corrections, recording authorization, replay isolation and security recovery drills |

No protected writer becomes available until its required enforcement and verification are active.

---

## Spring Boot and Spring Modulith architecture

### Module placement

Retain the modular monolith.

Introduce access-control responsibilities within the proposed commerce module initially, using explicit application interfaces and internal implementation packages.

A possible organization is:

```text
io.github.mhnuk2007.finsim.commerce
├── CommerceService.java
├── MerchantContext.java
├── OperatorContext.java
├── Permission.java
├── AccessDecision.java
├── web
│   ├── PaymentIntentController.java
│   ├── RefundController.java
│   └── MerchantEventController.java
└── internal
    ├── access
    │   ├── CredentialService.java
    │   ├── AuthorizationPolicy.java
    │   ├── AccessContextResolver.java
    │   ├── ResourceOwnershipPolicy.java
    │   └── CredentialRepository.java
    ├── audit
    ├── command
    ├── operation
    ├── work
    ├── event
    ├── claim
    └── dispute
```

This is an illustrative package structure.

Shared operator and replay infrastructure may require a separately reviewed neutral security interface when integration crosses application-module boundaries.

Do not introduce reverse dependencies from the transfer, authorization, ledger or simulation modules into commerce security internals.

### Dependency direction

```mermaid
flowchart TD
  http["Protected HTTP adapters"] --> auth["Authentication adapter"]
  auth --> ctx["Trusted access context"]
  ctx --> app["Application service"]
  app --> policy["Authorization policy"]
  app --> lifecycle["Published lifecycle API"]
  app --> domain["Commerce domain"]
  policy --> repo["Internal grant repository"]
  domain --> engine["Published financial engine APIs"]
  domain --> work["Durable work"]
  domain --> outbox["Transactional outbox"]
  engine --> ledger["Ledger"]
```

### Java permission sketch

```java
public enum Permission {
    PAYMENT_CREATE,
    PAYMENT_CONFIRM,
    PAYMENT_READ,
    PAYMENT_CANCEL,

    REFUND_CREATE,
    REFUND_READ,

    EVENT_READ,

    STATEMENT_IMPORT,
    STATEMENT_READ,
    COMPARISON_EXECUTE,
    COMPARISON_READ,
    DISCREPANCY_REVIEW,

    DISPUTE_OPEN,
    DISPUTE_RESPOND,
    DISPUTE_DECIDE,
    ADJUSTMENT_CORRECT,

    RECORDING_CREATE,
    RECORDING_IMPORT,
    RECORDING_EXPORT,

    REPLAY_EXECUTE,
    REPLAY_READ,
    REPLAY_CANCEL,

    EVIDENCE_READ,
    RECOVERY_EXECUTE
}
```

The final catalogue must include all supported actions and preserve default denial for unregistered capabilities.

### Authorization service sketch

```java
public interface SandboxAuthorization {

    AuthorizedMerchant requireMerchant(
            AccessContext access,
            Permission permission,
            FixtureContext fixture
    );

    AuthorizedOperator requireOperator(
            AccessContext access,
            Permission permission,
            FixtureContext fixture
    );

    void verifyOwnership(
            AuthorizedMerchant merchant,
            ResourceOwner owner
    );
}
```

### Merchant command sketch

```java
@Service
public final class PaymentApplicationService {

    private final SandboxAuthorization authorization;
    private final PaymentAdmission admission;

    public PaymentApplicationService(
            SandboxAuthorization authorization,
            PaymentAdmission admission) {
        this.authorization = authorization;
        this.admission = admission;
    }

    public PaymentReceipt confirm(
            AccessContext access,
            FixtureContext fixture,
            ConfirmPayment command) {

        var merchant = authorization.requireMerchant(
                access,
                Permission.PAYMENT_CONFIRM,
                fixture
        );

        return admission.confirm(
                merchant,
                command
        );
    }
}
```

The admission transaction must revalidate mutable grants and lifecycle authority, resolve ownership, coordinate the original command key and enforce ADR 0011 eligibility.

The preliminary application check cannot replace transactional authorization where a concurrent permission change matters.

### Spring Security integration

Introduce explicitly scoped security chains for the protected commerce and operator surfaces.

Use:

- Stateless application authentication.
- Explicit request authorization.
- Resource ownership checks in application services.
- A reviewed authentication provider.
- Consistent authentication and access-denied handlers.
- Restricted CORS configuration.
- Explicitly reviewed CSRF policy for each transport.
- No default interactive login or generated development credentials on the protected surface.

Preserve existing platform behaviour during adoption.

Test security-chain selection, unknown routes, management endpoints and alternate mappings. A newly introduced Spring Security dependency must not inadvertently expose protected endpoints or change existing client behaviour.

Do not depend exclusively on controller annotations or request-local security context for asynchronous financial work.

---

## Persistence and transaction design

Introduce additive Flyway migrations only after design adoption.

The reviewed baseline includes migrations through V16. Allocate the next available versions when implementation begins.

### Proposed records

| Record | Responsibility |
| --- | --- |
| `sandbox_principal` | Stable authenticated identity |
| `sandbox_credential` | Credential verification and lifecycle |
| `sandbox_grant` | Authorized permissions and resource scope |
| `sandbox_access_revision` | Mutable authorization version |
| `sandbox_audit_event` | Durable privileged-action attribution |
| `sandbox_service_binding` | Service identity and permitted execution boundary |

Reuse approved fixture, command, work and financial operation records from other ADRs.

Avoid duplicating financial state inside the security model.

```mermaid
erDiagram
  PRINCIPAL ||--o{ CREDENTIAL : holds
  PRINCIPAL ||--o{ GRANT : receives
  PRINCIPAL ||--o{ AUDIT_EVENT : initiates
  PRINCIPAL ||--o{ SERVICE_BINDING : operates
  FIXTURE ||--o{ GRANT : restricts
  OPERATION ||--o{ AUDIT_EVENT : contains
  WORK ||--o{ SERVICE_BINDING : requires
  GRANT ||--o{ FIXTURE : references
```

### Concurrency requirements

Serialize permission changes with affected authorization-sensitive local admissions.

Use durable policy revisions and conditional checks where appropriate.

Extend the ADR 0012 lock-order specification to include access-policy coordination consistently.

Proposed ordering:

1. Acquire applicable lifecycle authority.
2. Establish principal and policy coordination.
3. Coordinate the scoped command identity.
4. Lock the intent and attempt as required.
5. Lock the collection and claim or case.
6. Lock the financial binding and durable work.
7. Coordinate the event stream last.

Acquire only the locks relevant to the operation.

Use a consistent order when multiple principals or grants are involved.

Never retain database locks across participant HTTP calls.

When a policy change races dispatch preparation, establish the committed ordering and preserve evidence of whether financial execution may already have begun.

---

## Threat model

The following threats are mandatory considerations for the application sandbox.

| ID | Threat | Required mitigation |
| --- | --- | --- |
| ST-01 | Merchant accesses another merchant's payment | Trusted ownership checks |
| ST-02 | Application selects an unauthorized destination | Server-controlled fixture mapping |
| ST-03 | Merchant reaches administrative controls | Route and network separation |
| ST-04 | Old credential survives fixture replacement | Generation and credential fencing |
| ST-05 | Revocation abandons an uncertain payment | Independent recovery authority |
| ST-06 | Stale worker completes after takeover | Ownership epoch and service authority |
| ST-07 | Foreign event cursor exposes another stream | Scoped cursor validation |
| ST-08 | Merchant obtains raw reconciliation evidence | Restricted evidence projections |
| ST-09 | Operator impersonates an unauthorized dispute actor | Explicit actor permissions |
| ST-10 | Recorded scenario contains reusable credentials | Sanitized, validated exports |
| ST-11 | Replay reaches source environment | Fresh provisioning and destination restrictions |
| ST-12 | Virtual clock extends credential validity | Separate operational clock |
| ST-13 | Evidence collector changes financial records | Read-only grants and independent probes |
| ST-14 | Excessive imports exhaust resources | Bounded admission and resource limits |
| ST-15 | Sensitive information appears in CI artifacts | Redaction and artifact inspection |
| ST-16 | Authorization dependency fails open | Deny unverified access |
| ST-17 | Existing platform endpoint bypasses commerce policy | Explicit connectivity restrictions |
| ST-18 | Credential rotation defeats idempotency | Credential-independent business identity |

Maintain the detailed threat model in the proposed `docs/security/application-sandbox-threat-model.md` before enabling merchant financial commands.

---

## Observability and operational recovery

Expose bounded security metrics.

| Metric | Purpose |
| --- | --- |
| `sandbox.authentication.failures` | Track authentication failures |
| `sandbox.authorization.denials` | Track permission refusals |
| `sandbox.credentials.revocations` | Track credential revocation |
| `sandbox.access.stale_generation` | Identify stale fixture access |
| `sandbox.recovery.authority_blocked` | Identify obligations awaiting authorized recovery |
| `sandbox.evidence.access_denied` | Detect restricted evidence requests |
| `sandbox.audit.persistence_failures` | Identify unavailable audit persistence |
| `sandbox.replay.authorization_denials` | Track refused replay operations |

Use bounded dimensions such as principal category, action family and denial classification.

Keep individual credential IDs, merchant IDs, transaction IDs and order references out of metric labels.

Place restricted correlation information in authorized diagnostics.

### Operational response

When authorization infrastructure is unavailable:

1. Stop affected new admissions.
2. Preserve all existing operation identities.
3. Preserve uncertain outcomes and protected reservations.
4. Prevent unverified worker dispatch.
5. Continue independently authorized safe observation where available.
6. Record the unavailable authority.
7. Restore and verify access infrastructure.
8. Resume eligible recovery using original identities.

Never disable authentication globally to clear a recovery backlog.

---

## Migration, compatibility and rollback

### Deployment sequence

| Stage | Action |
| --- | --- |
| 1 | Inventory existing platform routes, controls and deployment access |
| 2 | Introduce disabled protected surfaces and security integration tests |
| 3 | Add principal, credential and grant persistence |
| 4 | Establish private fixture provisioning |
| 5 | Verify merchant route isolation and negative cases |
| 6 | Enable authorized read-only merchant inspection |
| 7 | Enable scoped merchant commands and bound recovery |
| 8 | Enable event delivery and independent store consumption |
| 9 | Enable refund, reconciliation and dispute permissions |
| 10 | Enable recording, export and isolated replay |

### Backward compatibility

Preserve:

- Existing `finsim/v1` participant operations.
- Existing financial engine APIs and state machines.
- Legacy administrative token semantics.
- Existing simulation-control restrictions.
- Existing platform-only development profiles.
- Existing authorization, transfer and ATM recovery behaviour.
- Existing CLI and Cockpit workflows.

This ADR introduces no new mandatory participant operation.

Changes to existing production deployment exposure require separately reviewed configuration and migration documentation.

### Rollback

When disabling commerce security integration:

- Stop new commerce admission.
- Prevent uncontrolled credential reuse.
- Preserve security records and grant history.
- Preserve financial operation bindings.
- Drain or quarantine affected work.
- Retain compatible recovery capability.
- Keep the existing platform control guards active.
- Verify that no protected endpoint becomes anonymously accessible.

A rollback must never expose resources that were previously protected.

Restoring a database backup containing historical credentials requires a trusted revocation and continuity check before reactivation. If continuity cannot be established, invalidate affected credentials and provision fresh authority.

---

## Alternatives considered

| Alternative | Reason for rejection or deferral |
| --- | --- |
| Reuse `FINSIM_ADMIN_TOKEN` everywhere | Provides insufficient identity separation and ownership controls |
| Leave all local merchant endpoints unrestricted | Prevents realistic authorization and isolation testing |
| Accept merchant identity from request headers | Allows callers to assert their own authority |
| Use one shared merchant and operator credential | Removes the control boundary required by M3 |
| Introduce mandatory JWT infrastructure immediately | Adds token lifecycle and revocation complexity without a demonstrated M3 requirement |
| Introduce Keycloak or another mandatory identity service | Increases deployment dependencies and first-run complexity |
| Implement public account registration | Expands the initial sandbox scope |
| Use network isolation alone | Does not establish resource ownership |
| Use controller annotations alone | Leaves asynchronous and internal execution paths insufficiently specified |
| Cancel every financial operation on credential revocation | Can abandon uncertain financial effects |
| Continue every admitted operation unconditionally | Ignores security suspension and dispatch eligibility |
| Introduce a dedicated identity microservice | Adds deployment and recovery complexity before demonstrated need |
| Require separate physical infrastructure per identity | Exceeds the initial private sandbox requirements |

---

## Consequences

### Positive

- Merchant applications can exercise realistic authorization behaviour.
- Financial identity remains stable throughout credential changes.
- Operators can simulate distinct business responsibilities.
- Independent evidence access becomes enforceable.
- Replay remains isolated from the originating environment.
- Financial recovery survives merchant credential revocation.
- Spring Modulith boundaries remain intact.
- Local Java and Python integrations avoid mandatory identity infrastructure.
- Later hosted deployment decisions have an established trust model.

### Negative and trade-offs

- Additional persistence and credential provisioning are required.
- Authorization-sensitive transactions require concurrency testing.
- Revocation semantics introduce operational complexity.
- Private transport and network isolation require documented setup.
- Additional application and integration tests increase CI workload.
- Historical evidence access requires explicit retention and visibility policies.
- Security integration must be tested against legacy platform behaviour.

### Deferred decisions

- Public registration and account management.
- Federated identity and enterprise SSO.
- Hosted multi-tenancy.
- Delegated merchant access.
- Cross-organization administration.
- Public webhook authentication.
- Hosted checkout sessions.
- External secrets-management integrations.
- Hardware-backed credential storage.
- Enterprise security reporting.

---

## Verification

The following checks define implementation obligations.

All checks begin as `UNRUN`.

A proposed check or illustrative example does not establish implementation evidence.

### A. Provisioning and authentication

| ID | Verification |
| --- | --- |
| AC-001 | Protected deployment cannot become ready with missing mandatory access configuration |
| AC-002 | Valid merchant credential authenticates within its provisioned scope |
| AC-003 | Missing credential returns 401 |
| AC-004 | Invalid credential returns 401 |
| AC-005 | Expired credential returns 401 |
| AC-006 | Revoked credential returns 401 |
| AC-007 | Credential supplied through query parameters grants no access |
| AC-008 | Existing administrative token grants no automatic merchant authority |
| AC-009 | Merchant credential grants no automatic operator authority |
| AC-010 | Unsupported principal or permission defaults to denial |

### B. Ownership and isolation

| ID | Verification |
| --- | --- |
| AC-011 | Merchant A cannot inspect merchant B's payment |
| AC-012 | Merchant A cannot confirm another merchant's intent |
| AC-013 | Merchant A cannot cancel another merchant's payment |
| AC-014 | Merchant A cannot refund another merchant's collection |
| AC-015 | Foreign and nonexistent resources preserve the same concealed-resource classification |
| AC-016 | List results exclude unauthorized resources and counts |
| AC-017 | Nested resource references preserve parent ownership |
| AC-018 | Unauthorized funding aliases are rejected before execution |
| AC-019 | Merchant cannot replace the configured destination |
| AC-020 | Identical order references in isolated environments remain independent |
| AC-021 | Two applications cannot duplicate a shared merchant objective |
| AC-022 | Cross-application receipt recovery requires explicit authority |

### C. Credential rotation and financial identity

| ID | Verification |
| --- | --- |
| AC-023 | Equivalent retry after credential rotation returns the original receipt |
| AC-024 | Changed payload after rotation preserves the idempotency conflict |
| AC-025 | Rotation does not create a second active payment attempt |
| AC-026 | Revocation before admission creates no financial operation |
| AC-027 | Revocation after admission preserves the original operation binding |
| AC-028 | Revocation after possible dispatch preserves uncertainty |
| AC-029 | Recovery remains available through independent authorized service identity |
| AC-030 | Revoked merchant cannot inspect historical receipts |
| AC-031 | Authorized successor can inspect permitted existing work |
| AC-032 | Concurrent revocation and admission have one recorded ordering |
| AC-033 | Revocation cannot release a protected hold |
| AC-034 | Revocation cannot restore consumed return capacity |

### D. Lifecycle and execution authority

| ID | Verification |
| --- | --- |
| AC-035 | A stale generation cannot admit merchant commands |
| AC-036 | Old credentials cannot authorize execution in a replacement fixture |
| AC-037 | Quarantined fixture rejects new financial execution |
| AC-038 | Failed restore preserves existing control restrictions |
| AC-039 | In-process takeover advances ownership without changing business identity |
| AC-040 | Revoked worker cannot claim new work |
| AC-041 | Stale worker cannot commit a protected completion |
| AC-042 | Authorized replacement worker recovers the original operation |
| AC-043 | Worker cannot change amount, destination or provider |
| AC-044 | Missing recovery authority produces a durable blocked case |
| AC-045 | Virtual time advancement does not expire security credentials |
| AC-046 | Paused virtual time does not prevent operational credential expiry |
| AC-047 | Old credentials remain invalid after unauthorized backup restoration |
| AC-048 | Historical inspection does not provide mutation authority |

### E. Event delivery and fulfilment

| ID | Verification |
| --- | --- |
| AC-049 | Event stream requires authorized merchant and application |
| AC-050 | Foreign cursor exposes no event data |
| AC-051 | Obsolete authorized generation returns 409 |
| AC-052 | Expired cursor returns 410 only within valid authorized scope |
| AC-053 | Credential rotation preserves the authorized consumer checkpoint |
| AC-054 | Resynchronization inventory enforces the original access policy |
| AC-055 | Duplicate deliveries after rotation cannot create duplicate fulfilment |
| AC-056 | Stale fulfilment authority cannot dispatch into a replacement fixture |
| AC-057 | An already received disqualifying event prevents unsafe local fulfilment |
| AC-058 | Event polling cannot change financial state |

### F. Reconciliation and disputes

| ID | Verification |
| --- | --- |
| AC-059 | Merchant cannot import operator statements |
| AC-060 | Statement import requires a permitted registered source |
| AC-061 | Reviewer access cannot mutate financial postings |
| AC-062 | Unauthorized access reveals no raw statement rows |
| AC-063 | Removing reviewer access preserves pending admission restrictions |
| AC-064 | Merchant cannot impersonate an arbitrator |
| AC-065 | Dispute action records authenticated principal and simulated actor |
| AC-066 | Independent adjudication claim requires distinct authorized principals |
| AC-067 | Recovery worker cannot create a dispute decision |
| AC-068 | Correction authority cannot bypass adjustment eligibility |
| AC-069 | Revocation during an uncertain adjustment preserves the original obligation |
| AC-070 | Transfer-only dispute fixtures retain scoped operator authorization |

### G. Recorded replay and financial evidence

| ID | Verification |
| --- | --- |
| AC-071 | Recording creation requires explicit authority |
| AC-072 | Recording export excludes credentials and sensitive configuration |
| AC-073 | Imported recording grants no execution authority |
| AC-074 | Replay requires separately authorized target provisioning |
| AC-075 | Replay cannot access its original restricted environment |
| AC-076 | Unauthorized operator cannot inspect another experiment's evidence |
| AC-077 | Evidence collector cannot mutate financial records |
| AC-078 | Replay cancellation cannot abandon admitted financial obligations |
| AC-079 | Credential rotation does not alter normalized financial identity relationships |
| AC-080 | Security material is excluded from portable scenario comparisons |

### H. Operational and compatibility verification

| ID | Verification |
| --- | --- |
| AC-081 | Existing platform-only APIs retain documented behaviour |
| AC-082 | Existing participant conformance tests pass |
| AC-083 | Existing administrative guards remain effective |
| AC-084 | Merchant container cannot reach platform database or participant endpoints |
| AC-085 | Spring Modulith and architecture tests pass |
| AC-086 | Missing authorization infrastructure fails closed |
| AC-087 | Mandatory privileged audit persistence failure blocks new admission |
| AC-088 | Logs, traces, screenshots and CI artifacts exclude synthetic secret markers |
| AC-089 | Populated upgrade preserves recovery and authorization state |
| AC-090 | Rollback cannot expose previously protected endpoints |
| AC-091 | Java and Python clients demonstrate equivalent authorization behaviour |
| AC-092 | Security restrictions preserve the three required independent replay repetitions |
| AC-093 | When a participant applies an operation, its response is dropped, and downstream audit reporting is offline while durable authorization evidence and recovery authority stay available, the recovery worker reconciles the original operation under the same identity, retains the evidence for reporting once the service returns, and observes exactly one financial effect with no replacement operation |

### Test implementation

Use the following verification layers.

- JUnit tests for permission decisions and scope matching.
- jqwik properties for isolation, identity and permission invariants.
- Spring Security integration tests.
- MockMvc or equivalent HTTP contract verification.
- PostgreSQL Testcontainers for transaction ordering and revocation races.
- Spring Modulith verification.
- Independent Spring Boot and Python client tests.
- Docker Compose connectivity tests.
- Supervised process interruption exercises.
- Playwright tests for protected browser workflows.
- Financial evidence reports for applicable financial assertions.

Use deterministic barriers for concurrency tests.

Do not rely on arbitrary sleeps to establish authorization or revocation ordering.

---

## Requirements traceability

| Requirement | ADR sections | Verification |
| --- | --- | --- |
| FR-01–03 | §§1–4, 9, 11 | AC-001–010, AC-084, AC-091 |
| FR-04–08 | §§5–8, 12, 16–19 | AC-011–048 |
| FR-09–13 | §§8–13, 19 | AC-027–034, AC-049–058 |
| FR-14–15 | §§8–9, 14, 19 | AC-014, AC-034, AC-059–063 |
| FR-16–18 | §§14, 21 | AC-059–063, AC-076–077 |
| FR-19–21 | §§10, 14, 19 | AC-064–070 |
| FR-22–24 | §§15–18, 21 | AC-071–080, AC-092 |
| NFR-01 | §§12, 19 | Protected financial effects |
| NFR-02 | §§12, 16–19 | Recovery and interruption |
| NFR-03 | §§15, 18 | Replay repeatability |
| NFR-04 | §§3, 6, 11, 17 | Fixture and resource isolation |
| NFR-05 | §§1–22 | Complete authorization policy |
| NFR-06 | §§9, 11, 22 | Legacy compatibility and client parity |
| NFR-07 | §22 | Authorization overhead and operational measurements |
| NFR-08 | §§3–4 | Credential provisioning and onboarding |
| NFR-09 | §§12, 20–21 | Restricted diagnostics and auditability (`AC-087`, `AC-093`) |
| NFR-10 | §§9, 20, 22 | Accessible authorization and error workflows |

Extend the existing NFR-05 traceability entry to include T4 explicitly for refund, reconciliation and statement authorization.

### Financial correctness integration

| Financial check | Additional security obligation |
| --- | --- |
| FC-011a–d | Authorized checkout and fulfilment |
| FC-012 | Return ownership and credential-independent business references |
| FC-013 | Shared capacity restrictions survive permission changes |
| FC-014a/b | Authorized dispute actions and adjustments |
| FC-015a/b | Lifecycle authority and stale context rejection |
| FC-021 | Independent reconciliation evidence access |
| FC-022 | Original operation recovery across credential changes |
| FC-023 | Authorized isolated replay |
| FC-024 | Original reversal recovery after interruption and revocation |
| FC-025a–c | Independent authorized payment progress during recovery |
| FC-026 | Shared-account correctness remains protected by existing financial constraints |

Keep authorization checks separate from the financial verdict.

A test can establish correct access refusal while a related financial recovery requirement remains incomplete.

---

## Documentation alignment

Before enabling the affected capabilities, update the following documents.

| Document | Required alignment |
| --- | --- |
| [Security policy](../../SECURITY.md) | Distinguish existing platform access from protected M3 access |
| [Product vision](../product-vision.md) | Preserve synthetic-only application testing |
| [Glossary](../glossary.md) | Principal, credential, grant, authority, scope and simulated actor |
| [Financial domain model](../financial-domain-model.md) | Distinguish financial and authentication identities |
| [Application sandbox architecture](../architecture/application-sandbox.md) | Add trust boundaries and protected interfaces |
| [M3 SRS](../requirements/m3-application-sandbox.md) | Preserve NFR-05 and explicit negative acceptance criteria |
| [M3 SDD](../design/m3-application-sandbox.md) | Add authorization services, grant persistence and transaction coordination |
| [Transition plan](../architecture/transition-plan.md) | Security enablement and rollback gates |
| [Financial correctness matrix](../testing/financial-correctness-matrix.md) | Financial effects during credential and authority changes |
| [M3 test strategy](../testing/m3-test-strategy.md) | Negative authorization and isolation testing |
| [M3 traceability](../requirements/m3-traceability.md) | ADR 0019 and AC verification mapping |
| [Financial evidence report](../testing/financial-evidence-report.md) | Restricted evidence provenance and redaction |
| [Competitive architecture review](../research/competitive-architecture-review-2026-12.md) | Preserve distinctions between controlled simulations and independent evidence |

Update OpenAPI, API catalogue, CLI guidance, Cockpit documentation, reference-store setup and operator runbooks alongside the corresponding implementation.

---

## Decision requested

Adopt a scoped, private sandbox access-control architecture with:

- Explicitly provisioned principals and permissions.
- Independently authorized merchant and operator interfaces.
- Trusted fixture and financial resource ownership.
- Credential-independent financial identity.
- Durable recovery authority.
- Security freshness independent of financial time.
- Protected evidence collection and recorded replay.
- Auditable simulated actor responsibilities.
- Negative authorization testing.
- Backward-compatible phased deployment.

Preserve Spring Boot, Spring Modulith and PostgreSQL.

Preserve existing participant contracts, financial state machines, ledger ownership and locked financial rules.

Require separate architectural review for public multi-tenancy, external identity federation and production-facing payment integrations.

Acceptance of this ADR introduces no runtime endpoint, database migration, credential or deployment change.

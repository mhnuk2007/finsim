import type { Metadata } from "next";
import { createPageMetadata } from "@/lib/metadata";
import { REPO_BLOB, REPO_ISSUES, REPO_PULLS } from "@/lib/site-config";

export const metadata: Metadata = createPageMetadata({
  title: "Roadmap",
  description:
    "Transparent breakdown of shipped Milestone 1 features, active Milestone 2 design and ledger work, and planned Milestone 3 capabilities across FinSim.",
  path: "/roadmap",
});

const AVAILABLE_M1 = [
  "Versioned finsim/v1 HTTP/JSON participant contract (contract/finsim-v1.openapi.yaml)",
  "Four sample banks: Java 21 (Spring Boot), Python (FastAPI), Node.js/TypeScript (Fastify), and Go (net/http)",
  "Transfer orchestration, idempotency, and UNKNOWN reconciliation (ADR 0001)",
  "DELAY, TIMEOUT and DUPLICATE_DELIVERY with stage filters and optional lost timeout replies",
  "Declarative Scenario DSL (finsim/scenario/v1) and --verify-replay",
  "Execution traces (GET /api/v1/transfers/{transactionId}/trace) and Trace Waterfall",
  "Dynamic network directory discovery (GET /api/v1/networks/{networkId}/directory)",
  "CLI suite and 8-phase finsim verify --url conformance runner",
  "Docker Compose quickstart and OCI/Caddy deployment stack",
  "Vite + React 19 Simulation Cockpit (web/) with zero-backend Demo Mode and URL deep-linking",
  "Next.js 15 Public Website & Docs Hub (site/) with JSON-LD, llms.txt, and offline fonts",
  "Hosted prod guards (FINSIM_PLATFORM_ADMIN_ENABLED, FINSIM_PLATFORM_FAULT_INJECTION_ENABLED) and optional operator token",
];

const AVAILABLE_M2 = [
  {
    label: "ATM participant (atm-01), cassette simulation, and partial-dispense reconciliation",
    href: `${REPO_PULLS}/251`,
    refText: "#33 / #251",
    extra: { label: "ADR 0002 accepted (#178)", href: `${REPO_BLOB}/docs/adr/0002-atm-participant-and-partial-dispense.md` },
  },
  {
    label: "DiscreteVirtualClock engine, scenario ADVANCE_TIME, and Two-Clocks TraceEvent.virtualAt",
    href: `${REPO_PULLS}/185`,
    refText: "#185 / #235",
    extra: { label: "Virtual Clock architecture", href: `${REPO_BLOB}/docs/architecture/virtual-clock.md` },
  },
  {
    label: "Virtual clock HTTP API (/api/v1/clock), Cockpit VirtualClockWidget header bar (#264), and shared prod guard",
    href: `${REPO_PULLS}/264`,
    refText: "#173 / #256 / #264",
    extra: { label: "ADR 0003 (#186)", href: `${REPO_BLOB}/docs/adr/0003-virtual-clock-api-and-control-guard.md` },
  },
  {
    label: "Immutable double-entry ledger, V9 immutability rules, hold reservations, and run-scoped projections",
    href: `${REPO_PULLS}/258`,
    refText: "#28 / #258",
    extra: { label: "Ledger architecture", href: `${REPO_BLOB}/docs/architecture/ledger.md` },
  },
  {
    label: "Custom network creation API (POST /api/v1/networks) and CLI (finsim networks create)",
    href: `${REPO_PULLS}/252`,
    refText: "#205 / #252",
    extra: { label: "Registry guide", href: `${REPO_BLOB}/docs/registry.md` },
  },
  {
    label: "Institution status lifecycle (ACTIVE/SUSPENDED), member removal, and prod admin guard",
    href: `${REPO_PULLS}/271`,
    refText: "#194 / #271",
    extra: { label: "ADR 0007", href: `${REPO_BLOB}/docs/adr/0007-registry-lifecycle-api.md` },
  },
  {
    label: "Simulation state snapshot, restore, and baseline reset engine (/api/v1/simulations/*, Flyway V10, & 50-scenario isolation)",
    href: `${REPO_PULLS}/294`,
    refText: "#32 / #290–#294",
    extra: { label: "Lifecycle architecture", href: `${REPO_BLOB}/docs/architecture/simulation-lifecycle.md` },
  },
  {
    label: "Platform-managed card authorization lifecycle (/api/v1/authorizations*, Flyway V11, HOLD_CAPTURE, & VirtualClock expiry)",
    href: `${REPO_PULLS}/296`,
    refText: "#204 / #296",
    extra: { label: "Authorizations architecture", href: `${REPO_BLOB}/docs/architecture/authorizations.md` },
  },
  {
    label: "Paginated transfer history API (GET /api/v1/transfers, Flyway V12) & server-backed Cockpit Traces",
    href: `${REPO_PULLS}/334`,
    refText: "#170 / #334",
    extra: { label: "ADR 0008 accepted (#278)", href: `${REPO_BLOB}/docs/adr/0008-paginated-transfer-history-api.md` },
  },
  {
    label: "Hosted prod registry/fault guards, bearer-token hardening, and CLI --admin-token / FINSIM_ADMIN_TOKEN",
    href: `${REPO_PULLS}/388`,
    refText: "#177 / #280 / #388",
    extra: { label: "SECURITY.md", href: `${REPO_BLOB}/SECURITY.md` },
  },
  {
    label: "Strict payment leg evidence validation (empty/mismatched replies stay UNKNOWN) & 4-bank Conformance CI",
    href: `${REPO_PULLS}/342`,
    refText: "#58 / #305 / #342",
    extra: { label: "contract-v1.md", href: `${REPO_BLOB}/docs/contract-v1.md` },
  },
  {
    label: "ATM evidence & confirmDispense guards, hold protection, snapshot unresolved-transfer guard, stale IN_PROGRESS recovery, Flyway V14 journal/ATM invariants, and safe fault-seed validation",
    href: `${REPO_PULLS}/406`,
    refText: "#306 / #338 / #343–#346 / #401–#407",
    extra: { label: "database.md", href: `${REPO_BLOB}/docs/database.md` },
  },
  {
    label: "Shared PaymentLegEvidence scenario validation, operation-aware ATM/transfer idempotency, and responsive header scrolling with Playwright CI checks",
    href: `${REPO_PULLS}/410`,
    refText: "#356 / #358 / #375 / #409–#411",
    extra: { label: "api-catalogue.md", href: `${REPO_BLOB}/docs/api-catalogue.md` },
  },
  {
    label: "Cockpit edge query-preserving redirects & missing-bundle 404s, WCAG 2.5.3 accessible names, CLI EXIT_INCOMPLETE=3, and Demo storage-denied fallback",
    href: `${REPO_PULLS}/416`,
    refText: "#349 / #368 / #374 / #382–#383 / #413–#417",
    extra: { label: "roadmap.md", href: `${REPO_BLOB}/docs/roadmap.md` },
  },
  {
    label: "Local payment load benchmark, V15 capture settlement ownership, Playwright Demo Mode smoke tests, topology/Traces/stage-validation fixes, and V16 durable pending activation",
    href: `${REPO_PULLS}/473`,
    refText: "#324–#325 / #359–#360 / #363 / #365 / #419 / #421 / #440–#444 / #449 / #453–#454 / #462 / #473",
    extra: { label: "simulation-lifecycle.md", href: `${REPO_BLOB}/docs/architecture/simulation-lifecycle.md` },
  },
  {
    label: "Exact 48-bit Java PRNG snapshot v2 restoration, deterministic fault precedence (V17), and fault-rule contention profiling",
    href: `${REPO_PULLS}/492`,
    refText: "#321–#322 / #327 / #488 / #492 / #505",
    extra: { label: "fault-load.md", href: `${REPO_BLOB}/docs/architecture/fault-load.md` },
  },
  {
    label: "Demo precision, causal UTC traces, reset isolation, rejected-leg recovery, replay safety, and scoped preset fault cleanup",
    href: `${REPO_PULLS}/530`,
    refText: "#302 / #304 / #307–#308 / #316 / #339 / #354 / #502–#504 / #509–#511 / #529–#530 / #535",
    extra: { label: "known-limitations.md", href: `${REPO_BLOB}/docs/known-limitations.md` },
  },
  {
    label: "Responsive topology, light/dark axe-core contrast, authoritative directory guards, Checking/Connected/Unreachable Live state, and runnable Quickstart CI",
    href: `${REPO_PULLS}/541`,
    refText: "#309 / #312 / #351 / #366 / #369–#370 / #373 / #518 / #520–#521 / #528 / #531 / #533 / #536 / #538 / #541",
    extra: { label: "Quickstart guide", href: "/quickstart" },
  },
  {
    label: "Scoped ledger posting locks, batched registry reads, populated PostgreSQL V8/V12 upgrades, source-only Docker builds, 100-round opening-journal benchmarks, and OpenAPI/Spring/TypeScript contract alignment",
    href: `${REPO_PULLS}/534`,
    refText: "#323 / #350 / #361–#362 / #376–#377 / #379 / #512–#515 / #519 / #534 / #539",
    extra: { label: "lifecycle-load.md", href: `${REPO_BLOB}/docs/architecture/lifecycle-load.md` },
  },
  {
    label: "Production-path site-to-Cockpit CI, homepage keyboard tabs and outcome-aware Cockpit accessibility, network-aware transfer deep links, and transfer history page-boundary detection",
    href: `${REPO_PULLS}/544`,
    refText: "#320 / #352 / #364 / #542 / #544–#545 / #547",
    extra: { label: "api-catalogue.md", href: `${REPO_BLOB}/docs/api-catalogue.md` },
  },
  {
    label: "Participant-confirmed UNKNOWN evidence and cross-view Resolve safety, Demo session-scoped links and trace cache isolation, required non-blank networkId validation, and ADR 0009 Phase 1 contract alignment",
    href: `${REPO_PULLS}/546`,
    refText: "#315 / #546 / #548 / #550–#552",
    extra: { label: "UNKNOWN guide", href: "/docs/unknown-reconciliation" },
  },
  {
    label: "Fault count compensation on unsaved operations, Cockpit NetworkView administration controls, large-directory incremental bank rendering and search, and batched stage/trace persistence",
    href: `${REPO_PULLS}/559`,
    refText: "#212 / #326 / #371 / #556–#559",
    extra: { label: "large-directories.md", href: `${REPO_BLOB}/docs/architecture/large-directories.md` },
  },
  {
    label: "Guided lost-reply lesson, V19 restored journal sealing, Cockpit Cards view (ADR 0004), V20 hold/debit admission protection, and benchmark baseline restoration",
    href: `${REPO_PULLS}/572`,
    refText: "#213 / #314 / #561 / #564 / #568 / #570–#573",
    extra: { label: "authorizations.md", href: `${REPO_BLOB}/docs/architecture/authorizations.md` },
  },
  {
    label: "Cockpit follows Live run changes, saves and restores snapshots, reports rejected presets and keeps separate retry keys for card requests",
    href: `${REPO_PULLS}/579`,
    refText: "#575 / #578–#581",
    extra: { label: "Cockpit guide", href: `${REPO_BLOB}/web/README.md` },
  },
  {
    label: "Guidance for uncertain payment outcomes and V21 checks on the fault rule instance when reserving or returning a count",
    href: `${REPO_PULLS}/584`,
    refText: "#583 / #584",
    extra: { label: "Retry guidance", href: "/docs/unknown-reconciliation" },
  },
];

const INTERFACES = [
  ["Transfers, traces and resolution", "Yes", "Yes", "Yes", "Workbench", "/quickstart#demo"],
  ["Targeted faults", "Yes", "Guarded", "Local", "Fault Rules", "/docs/fault-injection"],
  ["Virtual clock", "Yes", "Guarded advance", "Offline steps", "Clock header", "/docs/architecture"],
  ["Scenario replay", "Presets only", "No runner", "Offline", "Planned", "/quickstart#scenario"],
  ["Snapshots and restore", "Yes", "Guarded", "—", "Clock header", `${REPO_BLOB}/docs/architecture/simulation-lifecycle.md#snapshots-and-reset-in-the-cockpit`],
  ["Journal inspection", "—", "Planned", "—", "Planned", 172],
  ["Participant balances", "Yes", "Planned", "—", "Demo only", 211],
  ["Card holds and capture", "Yes", "Yes", "—", "Cards tab", `${REPO_BLOB}/docs/architecture/authorizations.md#follow-a-hold-in-the-cockpit`],
  ["ATM withdrawals", "—", "Yes", "—", "Planned", 179],
  ["Network administration", "Yes", "Guarded", "Local", "Network tab", "/quickstart#demo"],
  ["Transfer history", "Yes", "Yes", "Local", "Traces tab", `${REPO_BLOB}/docs/quickstart.md#listing-transfer-history`],
] as const;

const ACCEPTED_DESIGNS = [
  {
    label: "Read-only Double-Entry Ledger HTTP APIs (/api/v1/ledger/*, active-run scoped)",
    href: `${REPO_ISSUES}/172`,
    refText: "#172",
    extra: { label: "ADR 0006 accepted (#260)", href: `${REPO_BLOB}/docs/adr/0006-ledger-read-api.md` },
  },
  {
    label: "Sample-bank, verifier and scenario support for ACCOUNT_INQUIRY (contract and registry shipped in #552 and #553)",
    href: `${REPO_ISSUES}/171`,
    refText: "#171",
    extra: { label: "ADR 0009 accepted (#341)", href: `${REPO_BLOB}/docs/adr/0009-optional-account-inquiry-capability.md` },
  },
];

const PLANNED_M2 = [
  { label: "Record both duplicate deliveries in the trace", href: `${REPO_ISSUES}/115`, refText: "#115" },
  { label: "Export a reproducible scenario for sharing across sessions", href: `${REPO_ISSUES}/317`, refText: "#317" },
  { label: "Verify keyboard and screen reader access to walkthroughs, mode controls and payment feedback", href: `${REPO_ISSUES}/318`, refText: "#318" },
  { label: "Bound snapshot and sample-bank state while preserving replay evidence", href: `${REPO_ISSUES}/328`, refText: "#328" },
  { label: "Cockpit scenario import and replay comparison", href: `${REPO_ISSUES}/201`, refText: "#201" },
  { label: "Interactive Cockpit ATM cassette & partial-dispense simulator (Live API unblocked by #251)", href: `${REPO_ISSUES}/179`, refText: "#179" },
  { label: "Interactive Cockpit ledger & balance inspector (core ledger shipped in #258; Live view depends on #171 and #172)", href: `${REPO_ISSUES}/211`, refText: "#211" },
  { label: "Hosted-demo transfer rate limits and prod DB cleanup (#177 follow-up)", href: `${REPO_ISSUES}/281`, refText: "#281" },
];

export default function RoadmapPage() {
  return (
    <main className="pt-[68px]">
      <section className="py-16 border-b border-[var(--border)]">
        <div className="w-full max-w-[1200px] mx-auto px-6">
          <h1 className="text-[clamp(2.25rem,4vw,3.5rem)] font-bold tracking-[-0.035em] leading-[1.06] max-w-[20ch]">
            What can I run today?
          </h1>
          <p className="mt-5 text-base text-[var(--muted)] max-w-[62ch]">
            FinSim only claims what runs on <code className="font-mono text-[var(--ink)]">main</code>.
            For the authoritative milestone table and fidelity tags, see{" "}
            <a
              href={`${REPO_BLOB}/docs/roadmap.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[var(--accent)] underline"
            >
              docs/roadmap.md
            </a>
            .
          </p>
        </div>
      </section>

      <section className="py-16 border-b border-[var(--border)]">
        <div className="w-full max-w-[1200px] mx-auto px-6 space-y-14 [overflow-wrap:anywhere]">
          <section id="availability" className="scroll-mt-24 space-y-4">
            <h2 className="type-heading">Availability by interface</h2>
            <p className="max-w-[74ch]">Demo runs in your tab. Live API refers to a running server. Guarded actions depend on deployment settings. A dash means there is no dedicated command or view.</p>
            <div className="min-w-0 max-w-full overflow-x-auto" role="region" aria-label="Availability by interface table" tabIndex={0}>
              <table className="min-w-[680px] w-full text-left text-sm">
            <caption className="sr-only">Feature availability in Demo, Live API, CLI and Cockpit, with the next step for each feature</caption>
                <thead><tr>{["Feature", "Demo", "Live API", "CLI", "Cockpit", "Next step"].map(h => (
                  <th key={h} scope="col" className="py-3 pr-4">{h}</th>
                ))}</tr></thead>
                <tbody>{INTERFACES.map(([name, demo, api, cli, ui, target]) => (
                  <tr key={name} className="border-t border-[var(--border)]">
                    <th scope="row" className="py-3 pr-4 font-medium">{name}</th>
                    {[demo, api, cli, ui].map((value, i) => <td key={i} className="py-3 pr-4">{value}</td>)}
                    <td><a className="underline text-[var(--accent)]" aria-label={`${typeof target === "number" ? `#${target}` : "Guide"}: ${name} details`}
                      href={typeof target === "number" ? `${REPO_ISSUES}/${target}` : target}>
                      {typeof target === "number" ? `#${target}` : "Guide"}
                    </a></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p>Restoring a snapshot requires the original JVM boot. External banks keep their own balances.
              The CLI supports <code className="font-mono text-[var(--ink)]">--admin-token</code> and{" "}
              <code className="font-mono text-[var(--ink)]">FINSIM_ADMIN_TOKEN</code> (#388). See the{" "}
              <a href={`${REPO_BLOB}/docs/known-limitations.md`} className="underline">known limitations</a>.</p>
            <p>Milestone 1 is complete. Milestone 2 is active. Milestone 3 remains planned.</p>
            <p>
              A separate release risk is tracked in{" "}
              <a className="underline" href={`${REPO_ISSUES}/585`}>#585</a>.
              A payment worker can resume after recovery has taken over and duplicate a financial effect.
              This issue is outside the 38 tracker items.
            </p>
          </section>
          <div>
            <h2 className="type-heading text-[var(--emerald)]">
              Available Today: Milestone 1
            </h2>
            <ul className="mt-5 border-t border-[var(--border-strong)] divide-y divide-[var(--border)]">
              {AVAILABLE_M1.map((item) => (
                <li key={item} className="py-3.5 text-base text-[var(--ink)]">
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h2 className="type-heading text-[var(--emerald)]">
              Available Today: Milestone 2 Foundations &amp; Shipped Capabilities
            </h2>
            <ul className="mt-5 border-t border-[var(--border-strong)] divide-y divide-[var(--border)]">
              {AVAILABLE_M2.map((item) => (
                <li
                  key={item.refText}
                  className="py-3.5 flex flex-wrap items-baseline justify-between gap-3 text-base"
                >
                  <span className="text-[var(--ink)]">{item.label}</span>
                  <span className="font-mono text-sm space-x-3">
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--accent)] hover:underline"
                    >
                      {item.refText}
                    </a>
                    <a
                      href={item.extra.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--muted)] hover:text-[var(--ink)] hover:underline"
                    >
                      {item.extra.label}
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h2 className="type-heading text-[var(--amber)]">
              Accepted designs with implementation work remaining
            </h2>
            <ul className="mt-5 border-t border-[var(--border-strong)] divide-y divide-[var(--border)]">
              {ACCEPTED_DESIGNS.map((item) => (
                <li
                  key={item.refText}
                  className="py-3.5 flex flex-wrap items-baseline justify-between gap-3 text-base"
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-sm space-x-3">
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--accent)] hover:underline"
                    >
                      {item.refText}
                    </a>
                    <a
                      href={item.extra.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--muted)] hover:text-[var(--ink)] hover:underline"
                    >
                      {item.extra.label}
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h2 className="type-heading text-[var(--ink)]">
              Planned: Milestone 2 and Beyond
            </h2>
            <ul className="mt-5 border-t border-[var(--border-strong)] divide-y divide-[var(--border)]">
              {PLANNED_M2.map((item) => (
                <li
                  key={item.refText}
                  className="py-3.5 flex flex-wrap items-baseline justify-between gap-3 text-base text-[var(--muted)]"
                >
                  <span>{item.label}</span>
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-sm text-[var(--accent)] hover:underline"
                  >
                    {item.refText}
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-5 text-sm text-[var(--muted)]">
              Demo now checks a confirmed debit before continuing to the destination. The{" "}
              <a className="underline" href="/docs/unknown-reconciliation#lost-debit">lost debit exercise</a>{" "}
              demonstrates the recovery shipped in{" "}
              <a className="underline" href={`${REPO_PULLS}/331`}>#331</a>.
              Remaining correctness, onboarding and performance work is tracked in{" "}
              <a
                href={`${REPO_ISSUES}/300`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[var(--accent)] underline"
              >
                Milestone 2 Master Tracker #300
              </a>{" "}
              (<strong>28/38 — 73.7%</strong> complete as of 1 January 2027). Proposed evolution into a universal financial sandbox is under public consultation in{" "}
              <a
                href={`${REPO_ISSUES}/450`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[var(--accent)] underline"
              >
                #450
              </a>
              . Future exploration includes disputes and chargebacks, clearing and netting, ISO
              20022 adapters, and FX conversion as documented in{" "}
              <a
                href={`${REPO_BLOB}/docs/roadmap.md`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[var(--accent)] underline"
              >
                docs/roadmap.md
              </a>
              .
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}

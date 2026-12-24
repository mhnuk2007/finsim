import type { Metadata } from "next";
import Link from "next/link";
import { CopyCode } from "@/components/CopyCode";
import { DocsShell } from "@/components/DocsShell";
import { createPageMetadata } from "@/lib/metadata";
import { REPO_BLOB } from "@/lib/site-config";
import { faultCommand, scenarioCommand } from "@/lib/tutorial";
import example from "@/lib/payment-example.json";

export const metadata: Metadata = createPageMetadata({
  title: "Fault Injection & Scenario Replay",
  description: "Compare two credit timeouts, configure stage and behavior by API or CLI, and replay a local fixture.",
  path: "/docs/fault-injection",
  type: "article",
});

const link = "text-[var(--accent)] underline underline-offset-4";
const rule = example.fault;
const scenario = "docs/scenarios/lost-credit-timeout-and-recovery.yaml";

export default function FaultInjectionDocsPage() {
  return (
    <DocsShell
      title="What happens when a credit times out?"
      description="A bank can credit an account and lose its reply. The switch sees the same timeout as a request that never arrived. A status query tells the two cases apart."
      sourcePath={scenario}
    >
      <section className="space-y-3">
        <h2 className="type-heading">Two ways to reach UNKNOWN</h2>
        <p>On a fresh local stack, send $50 from bank-a / ACC-1 to bank-b / ACC-2. The Java recipient starts with $100. Each row is a separate experiment with a one-use CREDIT timeout.</p>
        <div className="overflow-x-auto">
          <table className="text-sm text-left w-full">
            <thead><tr>{["Behavior", "Before Resolve", "Bank reply", "After Resolve"].map(title =>
              <th key={title} className="py-3 pr-4">{title}</th>)}</tr></thead>
            <tbody>
              <tr className="border-y border-[var(--border)]">
                <td className="py-3 pr-4 font-mono [overflow-wrap:anywhere]">BEFORE_PROCESSING</td>
                <td>$100</td><td className="pr-4">404, leg absent</td><td>Send the credit once → $150</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-mono [overflow-wrap:anywhere]">RESPONSE_LOST_AFTER_PROCESSING</td>
                <td>$150</td><td className="pr-4">COMPLETED</td><td>Confirm the existing credit → $150</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          To compare a lost request with a lost reply at the sender, follow the{" "}
          <Link className={link} href="/docs/unknown-reconciliation#lost-debit">Demo debit exercise</Link>.
          It uses a different amount and starting balances.
        </p>
        <p>The optional stage selects the leg: DEBIT, DEBIT_SOURCE, CREDIT, CREDIT_DESTINATION, RESOLVE_CREDIT, REVERSAL or RESOLVE_REVERSAL. Leave stage out to match any stage. The API, CLI, Cockpit (including Demo Mode) and scenario files support both timeout behaviors. behavior defaults to BEFORE_PROCESSING and applies only to TIMEOUT; a lost reply is RESPONSE_LOST_AFTER_PROCESSING.</p><p>In a rule, target is the institution, type is the fault, times caps how many matching calls use the rule, probability is the chance from 0 to 1 (default 1), and seed makes a probabilistic rule reproducible. The examples below use times 1, so only the first matching credit is affected.</p><p>
          DELAY adds latency and DUPLICATE_DELIVERY repeats a leg with its original key.</p>
      </section>
      <section className="space-y-4" id="local-rule">
        <h2 className="type-heading">Register one rule locally</h2>
        <p>Use a private <Link className={link} href="/quickstart#local">local sandbox</Link> with no competing rules.
          Pick one of the CLI, HTTP or Cockpit options. Registering more than one creates separate rules.</p>
        <h3 className="font-semibold">CLI</h3>
        <CopyCode code={faultCommand} />
        <h3 className="font-semibold">HTTP via Bash</h3>
        <CopyCode code={`curl -i http://localhost:8080/api/v1/faults -H 'Content-Type: application/json' -d '${JSON.stringify(rule, null, 2)}'`} />
        <h3 className="font-semibold">Cockpit / Demo</h3><p>Open Fault Rules and set Target Institution to bank-b, Fault Type to TIMEOUT, Workflow Stage to CREDIT, Delivery Behavior to RESPONSE_LOST_AFTER_PROCESSING, and Times and Probability to 1. Choose Inject Fault Rule, then send the transfer. Expect UNKNOWN even though bank-b has already credited ACC-2; Resolve confirms that existing credit instead of sending another one. In Demo Mode the rule stays in your browser.</p><p>Expect 201 and a generated faultId. Register the rule before sending the transfer.
          A match uses the one remaining trigger. If you cancel, use <code>finsim fault list</code> and
          remove only your unused rule with <code>finsim fault remove &lt;faultId&gt;</code>.</p>
        <p>Hosted fault changes can return 403 ADMIN_DISABLED. Use Demo Mode or local Compose for this exercise.
          The current CLI does not send an operator token.</p>
      </section>
      <section className="space-y-4">
        <h2 className="type-heading">Replay without a server</h2>
        <p>The <a className={link} href={`${REPO_BLOB}/${scenario}`}>complete fixture</a> declares this equivalent rule under faultRules. Its ID belongs to the scenario.</p>
        <CopyCode code={`faultRules:
  - id: fault-timeout-bank-b-credit
    target: ${rule.target}
    type: ${rule.type}
    stage: ${rule.stage}
    behavior: ${rule.behavior}
    times: ${rule.times}`} />
        <CopyCode code={scenarioCommand} />
        <p>Run from the repository root after <Link className={link} href="/quickstart#setup">CLI setup</Link>.
          This checks the isolated Java runs against the fixture and each other. Expect $450 and $150.
          Live execution uses independent bank state and cannot be combined with --verify-replay or ADVANCE_TIME.</p>
        <p>For repeatable tests, keep the seed, engine, rule order and initial balances fixed.
          Review the <Link className={link} href="/docs/unknown-reconciliation">recovery decisions</Link> and{" "}
          <a className={link} href={`${REPO_BLOB}/docs/known-limitations.md`}>current limitations</a>.</p>
      </section>
    </DocsShell>
  );
}

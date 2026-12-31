import { AlertTriangle, History, RefreshCw } from "lucide-react";
import type { ConnectionMode, TraceEventDto, TransferResponse } from "@/api/types";
import {
  describeLeg,
  type Explanation,
  explainResolution,
  explainUnknown,
  isCreditUnsent,
  readEvidence,
  type TransferEvidence,
} from "@/features/traces/legEvidence";
import { PUBLIC_SITE_URL } from "@/lib/siteUrl";
import { cn, formatMoney } from "@/lib/utils";
import { getDemoAccounts } from "@/mocks/demoEngine";

function RuleLink({ anchor }: { anchor: string }) {
  return (
    <a
      href={`${PUBLIC_SITE_URL}/docs/unknown-reconciliation/#${anchor}`}
      target="_blank"
      rel="noreferrer"
      className="font-medium underline underline-offset-2"
    >
      See the rule in the decision table
    </a>
  );
}

function Legs({ transfer, evidence }: { transfer: TransferResponse; evidence: TransferEvidence }) {
  const source = transfer.from.institutionId;
  const legs = [
    { name: "Debit", text: describeLeg(evidence.debit, source) },
    {
      name: "Credit",
      text: isCreditUnsent(transfer, evidence) ? "Not sent" : describeLeg(evidence.credit, transfer.to.institutionId),
    },
    ...(evidence.reversal ? [{ name: "Refund", text: describeLeg(evidence.reversal, source) }] : []),
  ];
  return (
    <dl aria-label="Evidence for each leg" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {legs.map(({ name, text }) => (
        <div key={name} className="contents">
          <dt className="font-semibold">{name}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The balances of both accounts now. Only the Demo engine knows them: the Live API gives none with a transfer. */
function DemoBalances({ transfer }: { transfer: TransferResponse }) {
  const accounts = getDemoAccounts();
  const balances = [transfer.from, transfer.to].flatMap(({ institutionId, accountReference }) => {
    const name = `${institutionId}:${accountReference}`;
    const account = accounts[name];
    return account ? [`${name} ${formatMoney(account.balance, account.currency)}`] : [];
  });
  return balances.length > 0 ? <p>Balances now: {balances.join(", ")}</p> : null;
}

function Text({ transfer, evidence, explanation }: {
  transfer: TransferResponse;
  evidence: TransferEvidence | null;
  explanation: Explanation;
}) {
  return (
    <>
      <p>
        <strong>{explanation.summary}</strong> {explanation.detail}
      </p>
      {evidence && <Legs transfer={transfer} evidence={evidence} />}
    </>
  );
}

interface UnknownEvidenceProps {
  mode: ConnectionMode;
  transfer: TransferResponse;
  /** Undefined until the trace is there. */
  events: TraceEventDto[] | undefined;
  onResolve?: (transactionId: string) => void;
  resolving?: boolean;
  /** Why Resolve has to wait. */
  resolveHold?: string;
}

/** What is known of an UNKNOWN transfer, leg by leg, and how one that was UNKNOWN came out of it. */
export function UnknownEvidence({ mode, transfer, events, onResolve, resolving, resolveHold }: UnknownEvidenceProps) {
  const evidence = events ? readEvidence(transfer.transactionId, events) : null;

  if (transfer.state !== "UNKNOWN") {
    const wasUnknown = events?.some((event) => event.kind === "STATE_CHANGE" && event.fromState === "UNKNOWN");
    const resolution = wasUnknown && evidence ? explainResolution(transfer, evidence) : null;
    if (!resolution) return null;
    return (
      <section
        aria-label="How UNKNOWN was resolved"
        className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300"
      >
        <History className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1.5">
          <Text transfer={transfer} evidence={evidence} explanation={resolution} />
          {mode === "demo" && <DemoBalances transfer={transfer} />}
          <RuleLink anchor={resolution.anchor} />
        </div>
      </section>
    );
  }

  const explanation = explainUnknown(transfer, evidence ?? {});
  return (
    <section
      aria-label="What is known of this transfer"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
    >
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <div className="space-y-1.5 text-xs text-amber-800 dark:text-amber-200">
          <p className="font-semibold">
            Outcome uncertain — retries blocked (409 RECONCILIATION_REQUIRED)
          </p>
          <Text transfer={transfer} evidence={evidence} explanation={explanation} />
          <p>
            Pending action: <span className="font-mono font-semibold">{transfer.pendingAction}</span>.{" "}
            <RuleLink anchor={explanation.anchor} />
          </p>
        </div>
      </div>
      {onResolve && (
        <div className="flex max-w-60 flex-col items-end gap-1 text-right text-[11px] text-amber-800 dark:text-amber-200">
          <button
            type="button"
            disabled={resolving || resolveHold !== undefined}
            aria-describedby={resolveHold ? "resolve-hold" : undefined}
            onClick={() => onResolve(transfer.transactionId)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition motion-reduce:transition-none hover:bg-amber-400 disabled:opacity-50"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", resolving && "animate-spin motion-reduce:animate-none")} />
            {resolving ? "Resolving..." : "Resolve Transfer"}
          </button>
          {resolveHold && <p id="resolve-hold">{resolveHold}</p>}
        </div>
      )}
    </section>
  );
}

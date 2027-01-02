import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Banknote,
  Info,
  Pause,
  Play,
  RotateCcw,
  StepForward,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFinSimApi } from "@/api/FinSimApiContext";
import type { AtmWithdrawalResponse, ConnectionMode } from "@/api/types";
import { generateIdempotencyKey } from "@/lib/utils";
import { TraceWaterfall } from "@/features/traces/TraceWaterfall";
import { toAtmTraceQuery, toAtmTransferResponse } from "./atmTraceAdapter";
import { AtmDispenser } from "./components/AtmDispenser";
import { AtmTimeline } from "./components/AtmTimeline";
import { AtmTopologyPanel } from "./components/AtmTopologyPanel";
import { CassettePanel } from "./components/CassettePanel";
import { ReconciliationDashboard } from "./components/ReconciliationDashboard";
import { UnknownGate } from "./components/UnknownGate";
import {
  type AtmEngineState,
  buildAtmViewModel,
  createInitialAtmState,
  resolveAtmWithdrawal,
  stepAtmSimulation,
} from "./engine/atmEngine";
import { ATM_SCENARIOS, DEFAULT_ATM_SCENARIO_ID } from "./engine/scenarios";
import type {
  AtmConfig,
  AtmCurrency,
  AtmQueryResolution,
  AtmScenarioId,
  AtmSimulationSpeed,
} from "./types";

const DEFAULT_CONFIG: AtmConfig = {
  sourceInstitution: "bank-a",
  sourceAccount: "ACC-1",
  terminalId: "atm-01",
  amount: "200.00",
  currency: "USD",
  scenarioId: DEFAULT_ATM_SCENARIO_ID,
  queryResolution: "LEG_NOT_FOUND",
  seed: "atm-demo-42",
  speed: "normal",
};

const SPEED_MS: Record<AtmSimulationSpeed, number> = {
  slow: 1200,
  normal: 650,
  fast: 250,
};

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    mq.addEventListener?.("change", listener);
    return () => mq.removeEventListener?.("change", listener);
  }, []);

  return reduced;
}

interface AtmViewProps {
  mode: ConnectionMode;
  networkId: string;
}

export function AtmView({ mode, networkId }: AtmViewProps) {
  const { api, apiBaseUrl } = useFinSimApi(mode);
  const [config, setConfig] = useState<AtmConfig>(DEFAULT_CONFIG);
  const [configError, setConfigError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [liveSubmitting, setLiveSubmitting] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResult, setLiveResult] = useState<AtmWithdrawalResponse | null>(null);
  const [engineState, setEngineState] = useState<AtmEngineState>(() =>
    createInitialAtmState(DEFAULT_CONFIG, mode),
  );
  const reducedMotion = usePrefersReducedMotion();
  const playTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const directoryQuery = useQuery({
    queryKey: ["directory", mode, apiBaseUrl, networkId],
    queryFn: () => api.getNetworkDirectory(networkId),
    enabled: mode === "live",
  });

  const liveAtmParticipants = useMemo(
    () =>
      (directoryQuery.data?.participants ?? []).filter(
        (p) =>
          p.capabilities.includes("CASH_DISPENSE") && p.capabilities.includes("STATUS_QUERY"),
      ),
    [directoryQuery.data],
  );
  const liveAtmCapable = mode === "live" && liveAtmParticipants.length > 0;

  // Stop playback when switching modes or resetting.
  useEffect(() => {
    setIsPlaying(false);
    setEngineState((prev) => (prev.mode === mode ? prev : { ...prev, mode }));
  }, [mode]);

  const vm = useMemo(
    () => buildAtmViewModel(engineState, isPlaying),
    [engineState, isPlaying],
  );
  const traceTransfer = useMemo(
    () => toAtmTransferResponse(vm, networkId),
    [vm, networkId],
  );
  const traceQuery = useMemo(() => toAtmTraceQuery(vm), [vm]);

  // Clear timer on unmount or pause/completion/gate.
  useEffect(() => {
    if (playTimerRef.current) {
      clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    if (!isPlaying || mode !== "demo") return;
    if (engineState.isComplete || engineState.state === "UNKNOWN" || engineState.needsManualReview) {
      setIsPlaying(false);
      return;
    }
    const delay = reducedMotion ? 10 : SPEED_MS[config.speed];
    playTimerRef.current = setTimeout(() => {
      setEngineState((prev) => stepAtmSimulation(prev));
    }, delay);
    return () => {
      if (playTimerRef.current) {
        clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
    };
  }, [isPlaying, engineState, config.speed, mode, reducedMotion]);

  const reinit = (nextConfig: AtmConfig, advanceFirstStep = false): boolean => {
    try {
      const fresh = createInitialAtmState(nextConfig, mode);
      setConfigError(null);
      setIsPlaying(false);
      setEngineState(advanceFirstStep ? stepAtmSimulation(fresh) : fresh);
      return true;
    } catch (err) {
      setIsPlaying(false);
      setConfigError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const updateConfig = <K extends keyof AtmConfig>(key: K, value: AtmConfig[K]) => {
    const next = { ...config, [key]: value };
    setConfig(next);
    reinit(next, false);
  };

  const handleCurrencyChange = (currency: AtmCurrency) => {
    const defaultAmount = currency === "JPY" ? "20000" : "200.00";
    const next: AtmConfig = { ...config, currency, amount: defaultAmount };
    setConfig(next);
    reinit(next, false);
  };

  const handleStart = () => {
    if (mode !== "demo") return;
    reinit(config, true);
  };

  const handleStep = () => {
    if (mode !== "demo" || configError) return;
    setIsPlaying(false);
    setEngineState((prev) => stepAtmSimulation(prev));
  };

  const handleTogglePlay = () => {
    if (mode !== "demo" || configError) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (engineState.isComplete) {
      if (reinit(config, true)) {
        setIsPlaying(true);
      }
      return;
    }
    setIsPlaying(true);
  };

  const handleReset = () => {
    reinit(config, false);
  };

  const handleResolve = () => {
    if (mode !== "demo") return;
    setIsPlaying(false);
    setEngineState((prev) => resolveAtmWithdrawal(prev));
  };

  const handleSubmitLiveWithdrawal = async () => {
    if (mode !== "live" || !liveAtmCapable || configError) return;
    setLiveSubmitting(true);
    setLiveError(null);
    setLiveResult(null);
    try {
      const idempotencyKey = generateIdempotencyKey();
      const transfer = await api.createAtmWithdrawal(networkId, idempotencyKey, {
        from: {
          institutionId: config.sourceInstitution,
          accountReference: config.sourceAccount,
        },
        terminalId: config.terminalId,
        money: { amount: config.amount, currency: config.currency },
        reference: `ATM-${config.scenarioId}`,
      });
      const withdrawal = await api.getAtmWithdrawal(transfer.transactionId);
      setLiveResult(withdrawal);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : String(err));
    } finally {
      setLiveSubmitting(false);
    }
  };

  const controlsDisabled = mode !== "demo" || Boolean(configError);

  return (
    <div className="space-y-4">
      <div role="status" aria-live="polite" className="sr-only">
        {configError ?? vm.statusAnnouncement}
      </div>

      <section
        aria-labelledby="atm-heading"
        className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Banknote className="h-4 w-4 text-signal-600 dark:text-signal-400" aria-hidden="true" />
              <h2 id="atm-heading" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                ATM Partial-Dispense &amp; Cassette Simulator
              </h2>
              <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-800 dark:text-sky-300">
                Phase 3: Live API &amp; Capabilities
              </span>
              <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {vm.state}
              </span>
            </div>
            <p className="max-w-3xl text-xs text-slate-600 dark:text-slate-400">
              Physical truth must be established before financial compensation is calculated.
              Explore how partial jams, lost acknowledgements, duplicate deliveries, conflicting
              outcomes, and compensating-credit failures reconcile under ADR 0002.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={handleStart}
              className="inline-flex items-center gap-1.5 rounded-lg bg-signal-600 px-3 py-1.5 text-xs font-semibold text-white transition motion-reduce:transition-none hover:bg-signal-500 focus:outline-none focus:ring-2 focus:ring-signal-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400"
            >
              Start Withdrawal
            </button>
            <button
              type="button"
              disabled={controlsDisabled || vm.state === "UNKNOWN" || vm.needsManualReview}
              onClick={handleTogglePlay}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Play
                </>
              )}
            </button>
            <button
              type="button"
              disabled={
                controlsDisabled || vm.isComplete || vm.state === "UNKNOWN" || vm.needsManualReview
              }
              onClick={handleStep}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
              Step Forward
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
          </div>
        </div>

        {mode === "live" && (
          <div className="mt-3 space-y-2">
            {directoryQuery.isPending ? (
              <p
                role="status"
                className="flex items-start gap-2 rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
              >
                Checking network capabilities for <code>CASH_DISPENSE</code> and{" "}
                <code>STATUS_QUERY</code>…
              </p>
            ) : directoryQuery.isError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-900 dark:text-rose-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Could not verify Live ATM capabilities for network <code>{networkId}</code>.
                </span>
              </p>
            ) : !liveAtmCapable ? (
              <p
                role="status"
                className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-950 dark:text-amber-100"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <span>
                  <strong>ATM capability unavailable on {networkId}:</strong> No participant
                  advertises both <code>CASH_DISPENSE</code> and <code>STATUS_QUERY</code>. This
                  scenario is <strong>unavailable</strong> (not failed). Register an ATM
                  participant or switch to <strong>Demo Mode</strong>.
                </span>
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-950 dark:text-emerald-100">
                <span>
                  <strong>Live ATM available:</strong>{" "}
                  {liveAtmParticipants.map((p) => p.id).join(", ")} advertise{" "}
                  <code>CASH_DISPENSE</code> + <code>STATUS_QUERY</code>.
                </span>
                <button
                  type="button"
                  disabled={liveSubmitting || Boolean(configError)}
                  onClick={() => void handleSubmitLiveWithdrawal()}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 dark:bg-emerald-400 dark:text-slate-950 dark:hover:bg-emerald-300"
                >
                  {liveSubmitting ? "Submitting…" : "Submit Live Withdrawal"}
                </button>
              </div>
            )}

            {liveError && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-900 dark:text-rose-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Live ATM withdrawal failed: {liveError}</span>
              </p>
            )}

            {liveResult && (
              <div
                role="region"
                aria-label="Live ATM Withdrawal Result"
                className="rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                tx: {liveResult.transactionId} · state: {liveResult.state} · hardware:{" "}
                {liveResult.hardwareState} · dispensed: {liveResult.dispensedAmount ?? "null"} ·
                unfulfilled: {liveResult.unfulfilledAmount ?? "null"}
              </div>
            )}
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Source institution</span>
            <input
              type="text"
              value={config.sourceInstitution}
              onChange={(e) => updateConfig("sourceInstitution", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Source account</span>
            <input
              type="text"
              value={config.sourceAccount}
              onChange={(e) => updateConfig("sourceAccount", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>ATM terminal</span>
            <input
              type="text"
              value={config.terminalId}
              onChange={(e) => updateConfig("terminalId", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Amount</span>
            <input
              type="text"
              inputMode="decimal"
              value={config.amount}
              onChange={(e) => updateConfig("amount", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Currency</span>
            <select
              value={config.currency}
              onChange={(e) => handleCurrencyChange(e.target.value as AtmCurrency)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="USD">USD (2 dec)</option>
              <option value="EUR">EUR (2 dec)</option>
              <option value="GBP">GBP (2 dec)</option>
              <option value="JPY">JPY (0 dec)</option>
            </select>
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Seed</span>
            <input
              type="text"
              value={config.seed}
              onChange={(e) => updateConfig("seed", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 lg:col-span-2">
            <span>Fault scenario</span>
            <select
              value={config.scenarioId}
              onChange={(e) => updateConfig("scenarioId", e.target.value as AtmScenarioId)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {ATM_SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.number} — {s.label} ({s.shortTag})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-[11px] font-medium text-slate-700 dark:text-slate-300">
            <span>Speed</span>
            <select
              value={config.speed}
              onChange={(e) => updateConfig("speed", e.target.value as AtmSimulationSpeed)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="slow">Slow (1.2s / step)</option>
              <option value="normal">Normal (0.65s / step)</option>
              <option value="fast">Fast (0.25s / step)</option>
            </select>
          </label>
        </div>

        {config.scenarioId === "unknown-timeout" && (
          <div className="mt-3">
            <label className="inline-flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              <span>Authoritative ATM response on Resolve:</span>
              <select
                value={config.queryResolution}
                onChange={(e) =>
                  updateConfig("queryResolution", e.target.value as AtmQueryResolution)
                }
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="LEG_NOT_FOUND">404 LEG_NOT_FOUND (never recorded → full credit)</option>
                <option value="PARTIALLY_DISPENSED">PARTIALLY_DISPENSED (partial credit)</option>
                <option value="DISPENSED">DISPENSED (no credit)</option>
                <option value="NOT_DISPENSED">NOT_DISPENSED (full credit)</option>
                <option value="DIAGNOSTICS_PENDING">DIAGNOSTICS_PENDING (stay UNKNOWN)</option>
              </select>
            </label>
          </div>
        )}

        {configError && (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-900 dark:text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{configError}</span>
          </p>
        )}

        <p className="mt-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
          tx: {vm.transactionId} · scenario: {vm.scenarioLabel}
        </p>
      </section>

      <UnknownGate vm={vm} onResolve={handleResolve} />

      <AtmTopologyPanel vm={vm} networkId={networkId} />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <AtmDispenser vm={vm} reducedMotion={reducedMotion} />
          <CassettePanel vm={vm} />
        </div>
        <div className="space-y-4">
          <ReconciliationDashboard vm={vm} />
          <AtmTimeline vm={vm} />
        </div>
      </div>

      {vm.traceEvents.length > 0 && (
        <section aria-labelledby="atm-trace-waterfall-heading" className="space-y-2">
          <h3
            id="atm-trace-waterfall-heading"
            className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
          >
            Withdrawal Trace Waterfall (Synthetic)
          </h3>
          <TraceWaterfall
            mode="demo"
            transfer={traceTransfer}
            traceQuery={traceQuery}
          />
        </section>
      )}
    </div>
  );
}

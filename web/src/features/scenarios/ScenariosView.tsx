import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCode2,
  GitCompareArrows,
  Info,
  Play,
  RotateCcw,
  ShieldAlert,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ConnectionMode } from "@/api/types";
import { cn } from "@/lib/utils";
import { BUILTIN_SCENARIOS, DEFAULT_BUILTIN_SCENARIO_ID } from "./builtinScenarios";
import {
  formatCliVerifyCommand,
  runScenarioWithReplay,
  type ScenarioReplayReport,
} from "./replayComparator";
import { runScenarioIsolated, type ScenarioExecutionResult } from "./scenarioExecutor";
import { parseScenario } from "./scenarioParser";
import {
  evaluateScenarioCapabilities,
  type CapabilitySupportStatus,
  type ScenarioInputFormat,
  type ScenarioValidationResult,
} from "./types";

interface ScenariosViewProps {
  mode: ConnectionMode;
  networkId: string;
}

const CAPABILITY_BADGE_STYLES: Record<CapabilitySupportStatus, string> = {
  supported:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  planned:
    "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  unsupported:
    "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
};

const CAPABILITY_LABELS: Record<CapabilitySupportStatus, string> = {
  supported: "SUPPORTED",
  planned: "PLANNED",
  unsupported: "UNSUPPORTED",
};

function formatValidationAnnouncement(
  result: ScenarioValidationResult,
  label: string,
): string {
  const errorCount = result.issues.filter((i) => i.severity === "error").length;
  const warningCount = result.issues.filter((i) => i.severity === "warning").length;
  if (result.valid) {
    return `Validated ${label} (${result.format.toUpperCase()}): ${result.scenario.steps.length} step${result.scenario.steps.length === 1 ? "" : "s"}, ${warningCount} warning${warningCount === 1 ? "" : "s"}. No simulation executed.`;
  }
  return `Validation failed for ${label}: ${errorCount} error${errorCount === 1 ? "" : "s"}, ${warningCount} warning${warningCount === 1 ? "" : "s"}.`;
}

export function ScenariosView({ mode, networkId }: ScenariosViewProps) {
  const initialBuiltin =
    BUILTIN_SCENARIOS.find((entry) => entry.id === DEFAULT_BUILTIN_SCENARIO_ID) ??
    BUILTIN_SCENARIOS[0];

  const [selectedBuiltinId, setSelectedBuiltinId] = useState<string>(initialBuiltin.id);
  const [lastBuiltinId, setLastBuiltinId] = useState<string>(initialBuiltin.id);
  const [sourceLabel, setSourceLabel] = useState<string>(initialBuiltin.sourcePath);
  const [format, setFormat] = useState<ScenarioInputFormat>("auto");
  const [rawContent, setRawContent] = useState<string>(initialBuiltin.content);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [lastValidation, setLastValidation] = useState<ScenarioValidationResult | null>(() =>
    parseScenario(initialBuiltin.content, { format: "auto", activeNetworkId: networkId }),
  );
  const [validatedNetworkId, setValidatedNetworkId] = useState<string>(networkId);
  const [executionResult, setExecutionResult] = useState<ScenarioExecutionResult | null>(null);
  const [replayReport, setReplayReport] = useState<ScenarioReplayReport | null>(null);
  const [cliCopied, setCliCopied] = useState<boolean>(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputGenerationRef = useRef(0);

  const runValidation = (nextContent = rawContent, nextFormat = format, label = sourceLabel) => {
    const result = parseScenario(nextContent, {
      format: nextFormat,
      activeNetworkId: networkId,
    });
    setLastValidation(result);
    setValidatedNetworkId(networkId);
    setExecutionResult(null);
    setReplayReport(null);
    setExecutionError(null);
    setIsDirty(false);
    setStatusMessage(formatValidationAnnouncement(result, label));
  };

  // Re-evaluate context-dependent warnings (such as NETWORK_MISMATCH) when the active network changes,
  // while preserving custom scenario content and keeping the live status announcement synchronized.
  useEffect(() => {
    if (isDirty || lastValidation === null || validatedNetworkId === networkId) {
      return;
    }
    const result = parseScenario(rawContent, {
      format,
      activeNetworkId: networkId,
    });
    setLastValidation(result);
    setValidatedNetworkId(networkId);
    setStatusMessage(formatValidationAnnouncement(result, sourceLabel));
  }, [networkId, validatedNetworkId, isDirty, lastValidation, rawContent, format, sourceLabel]);

  const handleSelectBuiltin = (id: string) => {
    const entry = BUILTIN_SCENARIOS.find((item) => item.id === id);
    if (!entry) return;
    inputGenerationRef.current += 1;
    setSelectedBuiltinId(entry.id);
    setLastBuiltinId(entry.id);
    setSourceLabel(entry.sourcePath);
    setFormat("auto");
    setRawContent(entry.content);
    setUploadError(null);
    runValidation(entry.content, "auto", entry.sourcePath);
  };

  const handleResetToBuiltin = () => {
    handleSelectBuiltin(lastBuiltinId);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const generation = ++inputGenerationRef.current;
    try {
      const text = await file.text();
      if (generation !== inputGenerationRef.current) return;
      const lower = file.name.toLowerCase();
      const inferredFormat: ScenarioInputFormat = lower.endsWith(".json")
        ? "json"
        : lower.endsWith(".yaml") || lower.endsWith(".yml")
          ? "yaml"
          : "auto";
      setUploadError(null);
      setSelectedBuiltinId("custom");
      setSourceLabel(file.name);
      setFormat(inferredFormat);
      setRawContent(text);
      runValidation(text, inferredFormat, file.name);
    } catch {
      if (generation !== inputGenerationRef.current) return;
      setUploadError(`Could not read file "${file.name}".`);
    }
  };

  const errorIssues = (lastValidation?.issues ?? []).filter((i) => i.severity === "error");
  const warningIssues = (lastValidation?.issues ?? []).filter((i) => i.severity === "warning");
  const validatedScenario = !isDirty && lastValidation?.valid ? lastValidation.scenario : null;
  const capabilities = evaluateScenarioCapabilities(mode, validatedScenario);
  const canExecuteNow = mode === "demo" && validatedScenario !== null;

  const handleRunIsolated = () => {
    if (!canExecuteNow || !validatedScenario) return;
    try {
      const result = runScenarioIsolated(validatedScenario);
      setExecutionError(null);
      setReplayReport(null);
      setExecutionResult(result);
      const failedAssertions = result.assertions.filter((a) => !a.passed).length;
      setStatusMessage(
        result.passed
          ? `Isolated Demo run passed for ${result.scenarioName}: ${result.steps.length} step${result.steps.length === 1 ? "" : "s"}, ${result.assertions.length} assertion${result.assertions.length === 1 ? "" : "s"} passed. Active Demo session unchanged.`
          : `Isolated Demo run failed for ${result.scenarioName}: ${failedAssertions} assertion${failedAssertions === 1 ? "" : "s"} failed. Active Demo session unchanged.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setExecutionResult(null);
      setReplayReport(null);
      setExecutionError(message);
      setStatusMessage(`Isolated Demo execution failed: ${message}`);
    }
  };

  const handleRunReplayVerification = () => {
    if (!canExecuteNow || !validatedScenario) return;
    try {
      const report = runScenarioWithReplay(validatedScenario);
      setExecutionError(null);
      setExecutionResult(report.initialRun);
      setReplayReport(report);
      setStatusMessage(
        report.passed
          ? `Replay verification passed for ${report.initialRun.scenarioName}: ${report.verification.normalizedRun1.length} normalized trace events matched identically across two independent runs.`
          : `Replay verification reported differences for ${report.initialRun.scenarioName}: ${report.verification.diffs.length} divergence${report.verification.diffs.length === 1 ? "" : "s"}.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setExecutionResult(null);
      setReplayReport(null);
      setExecutionError(message);
      setStatusMessage(`Replay verification failed: ${message}`);
    }
  };

  const cliVerifyCommand = formatCliVerifyCommand(sourceLabel);

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(cliVerifyCommand);
      setCliCopied(true);
      setTimeout(() => setCliCopied(false), 2000);
    } catch {
      // Clipboard unavailable (e.g. restricted context); command text remains selectable.
    }
  };

  return (
    <div className="space-y-4">
      <section
        aria-labelledby="scenarios-heading"
        className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileCode2 className="h-4 w-4 text-signal-600 dark:text-signal-400" aria-hidden="true" />
              <h2
                id="scenarios-heading"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Scenario Runner
              </h2>
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                finsim/scenario/v1
              </span>
              <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-800 dark:text-sky-300">
                Phase 3: Replay Verification
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Load a built-in fixture or paste custom YAML/JSON to validate, run steps
              sequentially inside a fresh isolated in-memory environment, and compare two
              independent runs using canonical trace normalization. Running here never modifies
              your active {mode === "demo" ? "Demo" : "Live"} session, balances, transfers, or
              fault rules.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canExecuteNow}
              onClick={handleRunIsolated}
              aria-describedby="scenario-run-disabled-note"
              className="inline-flex items-center gap-1.5 rounded-lg bg-signal-600 px-3 py-1.5 text-xs font-semibold text-white transition motion-reduce:transition-none hover:bg-signal-500 focus:outline-none focus:ring-2 focus:ring-signal-500 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Run in Isolated Demo
            </button>
            <button
              type="button"
              disabled={!canExecuteNow}
              onClick={handleRunReplayVerification}
              aria-describedby="scenario-run-disabled-note"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              Run &amp; Verify Replay
            </button>
          </div>
        </div>
        <p
          id="scenario-run-disabled-note"
          className="mt-2 flex items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <span>
            {mode === "live"
              ? "Execution is disabled: Live API scenario orchestration is not yet available. Switch to Demo Mode to run an isolated preview, or run the CLI verify command below."
              : !validatedScenario
                ? "Validate a scenario definition to enable isolated Demo execution and replay verification. No scenario runs automatically on load, edit, or upload."
                : "Runs from fresh isolated in-memory state(s). Your active Demo session, balances, transfers, and fault rules remain untouched."}
          </span>
        </p>
      </section>

      <div className="sr-only" role="status" aria-live="polite">
        {statusMessage}
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: Input & Controls */}
        <section
          aria-labelledby="scenario-input-heading"
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              id="scenario-input-heading"
              className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
            >
              Scenario Definition
            </h3>
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
              Source: {sourceLabel}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="scenario-builtin-select" className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Built-in Scenario
              </span>
              <select
                id="scenario-builtin-select"
                name="builtinScenario"
                value={selectedBuiltinId}
                onChange={(e) => {
                  if (e.target.value === "custom") {
                    inputGenerationRef.current += 1;
                    setSelectedBuiltinId("custom");
                    setSourceLabel("Custom input");
                    setExecutionResult(null);
                    setReplayReport(null);
                    setExecutionError(null);
                    setIsDirty(true);
                    setStatusMessage("Scenario changed. Select Validate Scenario to re-validate.");
                    return;
                  }
                  handleSelectBuiltin(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950"
              >
                {BUILTIN_SCENARIOS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
                <option value="custom">Custom YAML / JSON</option>
              </select>
            </label>

            <label htmlFor="scenario-format-select" className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Input Format</span>
              <select
                id="scenario-format-select"
                name="scenarioFormat"
                value={format}
                onChange={(e) => {
                  const nextFormat = e.target.value as ScenarioInputFormat;
                  inputGenerationRef.current += 1;
                  setFormat(nextFormat);
                  setExecutionResult(null);
                  setReplayReport(null);
                  setExecutionError(null);
                  setIsDirty(true);
                  setStatusMessage(
                    "Input format changed. Select Validate Scenario to re-validate.",
                  );
                }}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="auto">Auto-detect (YAML / JSON)</option>
                <option value="yaml">YAML</option>
                <option value="json">JSON</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              id="scenario-file-upload"
              type="file"
              accept=".yaml,.yml,.json,application/json,text/yaml,application/x-yaml"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Load File
            </button>
            <button
              type="button"
              onClick={handleResetToBuiltin}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition motion-reduce:transition-none hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Fixture
            </button>
            <button
              type="button"
              onClick={() => runValidation()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition motion-reduce:transition-none hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Validate Scenario
            </button>
          </div>

          {uploadError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-300"
            >
              {uploadError}
            </p>
          )}

          <label htmlFor="scenario-editor" className="block space-y-1 text-xs">
            <span className="flex items-center justify-between font-medium text-slate-700 dark:text-slate-300">
              <span>Scenario YAML or JSON</span>
              {isDirty && (
                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                  UNVALIDATED EDITS
                </span>
              )}
            </span>
            <textarea
              id="scenario-editor"
              name="scenarioContent"
              value={rawContent}
              onChange={(e) => {
                inputGenerationRef.current += 1;
                setRawContent(e.target.value);
                setSelectedBuiltinId("custom");
                setSourceLabel("Custom input");
                setExecutionResult(null);
                setReplayReport(null);
                setExecutionError(null);
                setIsDirty(true);
                setStatusMessage("Scenario changed. Select Validate Scenario to re-validate.");
              }}
              spellCheck={false}
              rows={20}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </section>

        {/* Right: Validation Report, Preview & Capabilities */}
        <div className="space-y-4 lg:col-span-6">
          <section
            aria-labelledby="validation-heading"
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id="validation-heading"
                className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
              >
                Validation Result
              </h3>
              {lastValidation && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    isDirty
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      : lastValidation.valid
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300",
                  )}
                >
                  {isDirty ? (
                    <>
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      PENDING RE-VALIDATION
                    </>
                  ) : lastValidation.valid ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      VALID ({lastValidation.format.toUpperCase()})
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3 w-3" aria-hidden="true" />
                      INVALID ({lastValidation.format.toUpperCase()})
                    </>
                  )}
                </span>
              )}
            </div>

            {!isDirty && errorIssues.length > 0 && (
              <div
                role="alert"
                aria-label="Scenario validation errors"
                className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3"
              >
                <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                  {errorIssues.length} validation error{errorIssues.length === 1 ? "" : "s"}
                </p>
                <ul className="space-y-1.5 text-xs text-rose-900 dark:text-rose-200">
                  {errorIssues.map((issue, idx) => (
                    <li key={`${issue.code}-${issue.path}-${idx}`} className="font-mono text-[11px]">
                      <span className="font-semibold">[{issue.code}]</span>{" "}
                      <span className="underline decoration-rose-500/40">{issue.path}</span>:{" "}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!isDirty && warningIssues.length > 0 && (
              <div
                role="note"
                aria-label="Scenario validation warnings"
                className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
              >
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {warningIssues.length} warning{warningIssues.length === 1 ? "" : "s"}
                </p>
                <ul className="space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
                  {warningIssues.map((issue, idx) => (
                    <li key={`${issue.code}-${issue.path}-${idx}`} className="font-mono text-[11px]">
                      <span className="font-semibold">[{issue.code}]</span> {issue.path}:{" "}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!isDirty && validatedScenario && (
              <div className="space-y-3 text-xs">
                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div>
                    <dt className="text-[11px] text-slate-600 dark:text-slate-400">Name</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {validatedScenario.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-slate-600 dark:text-slate-400">Network / Seed</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {validatedScenario.network} · seed {validatedScenario.seed}
                    </dd>
                  </div>
                  {validatedScenario.description && (
                    <div className="col-span-2">
                      <dt className="text-[11px] text-slate-600 dark:text-slate-400">
                        Description
                      </dt>
                      <dd className="text-slate-800 dark:text-slate-200">
                        {validatedScenario.description}
                      </dd>
                    </div>
                  )}
                </dl>

                <div>
                  <h4 className="mb-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    Participants ({validatedScenario.participants.length})
                  </h4>
                  <ul className="space-y-1">
                    {validatedScenario.participants.map((p) => (
                      <li
                        key={p.id}
                        className="rounded-md border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-800"
                      >
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {p.id}
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          {" "}
                          —{" "}
                          {p.accounts
                            .map(
                              (a) =>
                                `${a.reference}: ${a.currency} ${a.initialBalance}${a.closed ? " (closed)" : ""}`,
                            )
                            .join(", ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="mb-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    Fault Rules ({validatedScenario.faultRules.length})
                  </h4>
                  {validatedScenario.faultRules.length === 0 ? (
                    <p className="text-slate-600 dark:text-slate-400">None declared.</p>
                  ) : (
                    <ul className="space-y-1">
                      {validatedScenario.faultRules.map((rule) => (
                        <li
                          key={rule.id}
                          className="flex items-start gap-1.5 rounded-md border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                        >
                          <ShieldAlert
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400"
                            aria-hidden="true"
                          />
                          <span>
                            <strong>{rule.id}</strong>: {rule.type} on {rule.target}
                            {rule.stage ? ` @ ${rule.stage}` : ""} ({rule.behavior}
                            {rule.times !== null ? `, times=${rule.times}` : ""}, p=
                            {rule.probability})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="mb-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    Steps ({validatedScenario.steps.length})
                  </h4>
                  <ol className="space-y-1">
                    {validatedScenario.steps.map((step) => (
                      <li
                        key={step.step}
                        className="rounded-md border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-800"
                      >
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {step.step}. {step.action}
                        </span>
                        {step.action === "TRANSFER" && step.from && step.to && (
                          <span className="text-slate-600 dark:text-slate-400">
                            {" "}
                            {step.currency} {step.amount} ({step.from.qualified} →{" "}
                            {step.to.qualified})
                          </span>
                        )}
                        {step.action === "RESOLVE" && step.transactionId && (
                          <span className="text-slate-600 dark:text-slate-400">
                            {" "}
                            tx={step.transactionId}
                          </span>
                        )}
                        {step.action === "ADVANCE_TIME" && (
                          <span className="text-slate-600 dark:text-slate-400">
                            {" "}
                            {step.advanceBy ? `by ${step.advanceBy}` : `to ${step.advanceTo}`}
                          </span>
                        )}
                        {step.expectedState && (
                          <span className="ml-1.5 text-emerald-700 dark:text-emerald-300">
                            expect={step.expectedState}
                            {step.expectedPendingAction
                              ? ` (${step.expectedPendingAction})`
                              : ""}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>

                <div>
                  <h4 className="mb-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    Assertions
                  </h4>
                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {validatedScenario.assertions.balances.length} balance assertion
                    {validatedScenario.assertions.balances.length === 1 ? "" : "s"} ·{" "}
                    {validatedScenario.assertions.trace.mustIncludeEvents.length} trace event
                    assertion
                    {validatedScenario.assertions.trace.mustIncludeEvents.length === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
            )}

            {isDirty && (
              <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
                Scenario text has changed. Select <strong>Validate Scenario</strong> to inspect the
                updated definition.
              </p>
            )}
          </section>

          <section
            aria-labelledby="capabilities-heading"
            className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3
              id="capabilities-heading"
              className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
            >
              Capability Readiness ({mode === "demo" ? "Demo Mode" : "Live API"})
            </h3>
            <ul className="space-y-2">
              {capabilities.map((cap) => (
                <li
                  key={cap.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {cap.label}
                    </span>
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                        CAPABILITY_BADGE_STYLES[cap.status],
                      )}
                    >
                      {CAPABILITY_LABELS[cap.status]}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                    {cap.detail}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {executionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <p className="font-semibold">Isolated Demo execution error</p>
          <p className="mt-1 font-mono text-[11px]">{executionError}</p>
        </div>
      )}

      {executionResult && (
        <section
          aria-labelledby="execution-result-heading"
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3
                id="execution-result-heading"
                className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
              >
                Isolated Demo Run Result — {executionResult.scenarioName}
              </h3>
              <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                Seed {executionResult.seed} · Virtual clock: {executionResult.startedVirtualTime} →{" "}
                {executionResult.finalVirtualTime} · Active Demo session unchanged
              </p>
            </div>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                executionResult.passed
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300",
              )}
            >
              {executionResult.passed ? (
                <>
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  PASS
                </>
              ) : (
                <>
                  <XCircle className="h-3 w-3" aria-hidden="true" />
                  FAIL ({executionResult.failures.length})
                </>
              )}
            </span>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Step Outcomes ({executionResult.steps.length})
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-2">Step</th>
                      <th className="py-1.5 pr-2">Action</th>
                      <th className="py-1.5 pr-2">Expected</th>
                      <th className="py-1.5 pr-2">Actual</th>
                      <th className="py-1.5 text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {executionResult.steps.map((s) => (
                      <tr key={s.step}>
                        <td className="py-1.5 pr-2">{s.step}</td>
                        <td className="py-1.5 pr-2 font-semibold">{s.action}</td>
                        <td className="py-1.5 pr-2 text-slate-600 dark:text-slate-400">
                          {s.expectedState ?? "—"}
                          {s.expectedPendingAction ? ` (${s.expectedPendingAction})` : ""}
                        </td>
                        <td className="py-1.5 pr-2">
                          {s.state}
                          {s.pendingAction !== "NONE" ? ` (${s.pendingAction})` : ""}
                          {s.reasonCode ? ` [${s.reasonCode}]` : ""}
                        </td>
                        <td className="py-1.5 text-right font-semibold">
                          <span
                            className={
                              s.passed
                                ? "text-emerald-800 dark:text-emerald-300"
                                : "text-rose-800 dark:text-rose-300"
                            }
                          >
                            {s.passed ? "PASS" : "FAIL"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Final Balances ({executionResult.balances.length})
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-2">Account</th>
                      <th className="py-1.5 pr-2">Initial</th>
                      <th className="py-1.5 pr-2">Expected</th>
                      <th className="py-1.5 pr-2">Actual</th>
                      <th className="py-1.5 text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {executionResult.balances.map((b) => (
                      <tr key={b.account}>
                        <td className="py-1.5 pr-2 font-semibold">{b.account}</td>
                        <td className="tabular-nums py-1.5 pr-2 text-slate-600 dark:text-slate-400">
                          {b.currency} {b.initialBalance}
                        </td>
                        <td className="tabular-nums py-1.5 pr-2 text-slate-600 dark:text-slate-400">
                          {b.expectedBalance ? `${b.currency} ${b.expectedBalance}` : "—"}
                        </td>
                        <td className="tabular-nums py-1.5 pr-2">
                          {b.currency} {b.actualBalance}
                        </td>
                        <td className="py-1.5 text-right font-semibold">
                          <span
                            className={
                              b.passed
                                ? "text-emerald-800 dark:text-emerald-300"
                                : "text-rose-800 dark:text-rose-300"
                            }
                          >
                            {b.expectedBalance ? (b.passed ? "PASS" : "FAIL") : "INFO"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {executionResult.assertions.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Assertions ({executionResult.assertions.filter((a) => a.passed).length}/
                {executionResult.assertions.length} passed)
              </h4>
              <ul className="space-y-1">
                {executionResult.assertions.map((a, idx) => (
                  <li
                    key={`${a.kind}-${a.label}-${idx}`}
                    className={cn(
                      "rounded-md border px-2.5 py-1.5 font-mono text-[11px]",
                      a.passed
                        ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-900 dark:text-emerald-200"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-900 dark:text-rose-200",
                    )}
                  >
                    <strong>[{a.passed ? "PASS" : "FAIL"}]</strong> {a.label} — expected:{" "}
                    {a.expected}, actual: {a.actual}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <summary className="cursor-pointer font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:text-slate-200">
              Recorded Trace Events ({executionResult.trace.length})
            </summary>
            <ol className="mt-2 space-y-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              {executionResult.trace.map((evt) => (
                <li key={evt.sequence}>
                  #{evt.sequence} [{evt.kind}] {evt.stage}
                  {evt.target ? ` → ${evt.target}` : ""}
                  {evt.faultId ? ` (fault=${evt.faultId})` : ""}
                  {evt.toState ? ` ${evt.fromState ?? "∅"}→${evt.toState}` : ""}
                  <span className="text-slate-500 dark:text-slate-400"> @ {evt.virtualAt}</span>
                </li>
              ))}
            </ol>
          </details>
        </section>
      )}
      {replayReport && (
        <section
          aria-labelledby="replay-diff-heading"
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3
                id="replay-diff-heading"
                className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300"
              >
                Replay Verification Diff
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {replayReport.verification.summary} Compares two isolated Demo preview runs only —
                not authoritative proof of Live API or real participant behavior.
              </p>
            </div>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                replayReport.verification.equivalent
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300",
              )}
            >
              {replayReport.verification.equivalent ? "EQUIVALENT" : "DIVERGED"}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950">
            <div className="min-w-0">
              <span className="mr-2 font-semibold text-slate-700 dark:text-slate-300">
                Equivalent CLI command:
              </span>
              <code className="break-all font-mono text-slate-900 dark:text-slate-100">
                {cliVerifyCommand}
              </code>
            </div>
            <button
              type="button"
              onClick={handleCopyCli}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-signal-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {cliCopied ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  Copy CLI
                </>
              )}
            </button>
          </div>

          {replayReport.verification.diffs.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-900 dark:text-rose-200"
            >
              <p className="font-semibold">
                {replayReport.verification.diffs.length} replay divergence
                {replayReport.verification.diffs.length === 1 ? "" : "s"}
              </p>
              <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
                {replayReport.verification.diffs.map((diff, idx) => (
                  <li key={`${idx}-${diff}`}>{diff}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">#</th>
                  <th className="py-1.5 pr-2">Run 1</th>
                  <th className="py-1.5 pr-2">Run 2</th>
                  <th className="py-1.5 pr-2">Req/Resp Hash</th>
                  <th className="py-1.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {replayReport.verification.eventRows.map((row) => (
                  <tr key={row.index}>
                    <td className="py-1.5 pr-2 text-slate-600 dark:text-slate-400">{row.index}</td>
                    <td className="py-1.5 pr-2">
                      {row.run1
                        ? `${row.run1.kind} ${row.run1.stage}${row.run1.toState ? ` → ${row.run1.toState}` : ""}`
                        : "—"}
                    </td>
                    <td className="py-1.5 pr-2">
                      {row.run2
                        ? `${row.run2.kind} ${row.run2.stage}${row.run2.toState ? ` → ${row.run2.toState}` : ""}`
                        : "—"}
                    </td>
                    <td className="py-1.5 pr-2 text-slate-600 dark:text-slate-400">
                      {row.run1?.requestPayloadHash
                        ? `${row.run1.requestPayloadHash.slice(0, 8)} / ${row.run1.responsePayloadHash?.slice(0, 8) ?? "∅"}`
                        : "—"}
                    </td>
                    <td className="py-1.5 text-right font-semibold">
                      <span
                        className={
                          row.matched
                            ? "text-emerald-800 dark:text-emerald-300"
                            : "text-rose-800 dark:text-rose-300"
                        }
                      >
                        {row.matched ? "MATCH" : "DIFF"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

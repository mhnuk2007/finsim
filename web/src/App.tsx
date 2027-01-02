import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Banknote,
  CreditCard,
  FileCode2,
  GitFork,
  Menu,
  Moon,
  Network as NetworkIcon,
  RotateCcw,
  ShieldAlert,
  Sun,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FinSimApiProvider, useFinSimApi } from "@/api/FinSimApiContext";
import {
  clearStoredOperatorToken,
  getStoredApiBaseUrl,
  getStoredOperatorToken,
  setStoredApiBaseUrl,
  setStoredOperatorToken,
} from "@/api/client";
import {
  formatMutationError,
  INITIAL_READ_ONLY_GUARD_STATE,
  isOperatorGuardError,
  type ReadOnlyGuardState,
  reduceReadOnlyGuardState,
  subscribeApiAuthEvents,
} from "@/api/readOnlyGuard";
import type { ConnectionMode, TransferResponse } from "@/api/types";
import { useSimulationRun } from "@/api/useSimulationRun";
import { VirtualClockWidget } from "@/components/clock/VirtualClockWidget";
import { LiveApiControl } from "@/components/live/LiveApiControl";
import { SyntheticBadge } from "@/components/shared/StateBadge";
import { ToastProvider, useToast } from "@/components/shared/Toast";
import { AtmView } from "@/features/atm/AtmView";
import { type CardSession, NO_CARDS } from "@/features/cards/cardSession";
import { CardsView } from "@/features/cards/CardsView";
import { FaultsView } from "@/features/faults/FaultsView";
import { NetworkView } from "@/features/network/NetworkView";
import { ScenariosView } from "@/features/scenarios/ScenariosView";
import { TracesView } from "@/features/traces/TracesView";
import { WorkbenchView } from "@/features/workbench/WorkbenchView";

import { evaluateCockpitRobotsContent, syncRobotsMeta } from "@/lib/robotsMeta";
import { transferOutcome } from "@/lib/transferOutcome";
import { PUBLIC_SITE_URL } from "@/lib/siteUrl";
import {
  buildCockpitSearch,
  type CockpitTabId,
  parseCockpitUrlState,
} from "@/lib/urlState";
import { cn } from "@/lib/utils";
import { getDemoSession, hasDemoChanges, resetDemoEngine } from "@/mocks/demoEngine";

type TabId = CockpitTabId;

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Workflow }[] = [
  { id: "workbench", label: "Workbench", icon: Workflow },
  { id: "cards", label: "Cards", icon: CreditCard },
  { id: "atm", label: "ATM", icon: Banknote },
  { id: "scenarios", label: "Scenarios", icon: FileCode2 },
  { id: "traces", label: "Traces", icon: Activity },
  { id: "faults", label: "Fault Rules", icon: ShieldAlert },
  { id: "network", label: "Network", icon: NetworkIcon },
];

const DEFAULT_MODE: ConnectionMode =
  import.meta.env.VITE_DEFAULT_MODE === "live" ? "live" : "demo";

/** What a reset or a restore replaces. Networks and institutions belong to no run. */
const RUN_QUERIES = ["transfers", "transfer", "trace", "faults", "clock", "card"];

interface RunChange {
  before: string;
  now: string;
  closedPayment?: string;
}

interface AppShellProps {
  tab: TabId;
  setTab: React.Dispatch<React.SetStateAction<TabId>>;
  networkId: string;
  setNetworkId: React.Dispatch<React.SetStateAction<string>>;
  onModeChange: (nextMode: ConnectionMode) => void;
  onApiBaseUrlChange: (nextUrl: string) => void;
  operatorToken: string;
  setOperatorToken: React.Dispatch<React.SetStateAction<string>>;
  guardState: ReadOnlyGuardState;
  setGuardState: React.Dispatch<React.SetStateAction<ReadOnlyGuardState>>;
  activeTransfer: TransferResponse | null;
  setActiveTransfer: React.Dispatch<React.SetStateAction<TransferResponse | null>>;
  pendingTxId: string | null;
  setPendingTxId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingDemoSession: string | null;
  lesson: boolean;
  setLesson: React.Dispatch<React.SetStateAction<boolean>>;
  scopeEpoch: number;
  setScopeEpoch: React.Dispatch<React.SetStateAction<number>>;
}

function AppShell({
  tab,
  setTab,
  networkId,
  setNetworkId,
  onModeChange,
  onApiBaseUrlChange,
  operatorToken,
  setOperatorToken,
  guardState,
  setGuardState,
  activeTransfer,
  setActiveTransfer,
  pendingTxId,
  setPendingTxId,
  pendingDemoSession,
  lesson,
  setLesson,
  scopeEpoch,
  setScopeEpoch,
}: AppShellProps) {
  const { api, mode, apiBaseUrl } = useFinSimApi();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [dark, setDark] = useState(() => {
    try {
      const saved = window.localStorage.getItem("finsim-theme");
      return saved ? saved === "dark" : true;
    } catch {
      return true;
    }
  });

  // Responsive sidebar state & trigger focus return
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const wasSidebarOpenRef = useRef(false);

  const [isUrlPopoverOpen, setIsUrlPopoverOpen] = useState(false);
  const [focusTokenOnOpen, setFocusTokenOnOpen] = useState(false);

  useEffect(() => {
    if (sidebarOpen) {
      wasSidebarOpenRef.current = true;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setSidebarOpen(false);
      };
      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    }
    if (wasSidebarOpenRef.current) {
      wasSidebarOpenRef.current = false;
      menuTriggerRef.current?.focus();
    }
  }, [sidebarOpen]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      window.localStorage.setItem("finsim-theme", dark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  useEffect(() => {
    if (mode !== "live") {
      setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
      return;
    }
    setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
    return subscribeApiAuthEvents((event) => {
      setGuardState((prev) => reduceReadOnlyGuardState(prev, event));
    });
  }, [mode, apiBaseUrl, setGuardState]);

  // Health check polling for Live API mode (every 15s)
  const healthQuery = useQuery({
    queryKey: ["health", mode, apiBaseUrl],
    queryFn: () => api.checkHealth(),
    refetchInterval: mode === "live" ? 15000 : false,
    enabled: mode === "live",
    // Offline, a check has to fail; one that waits for the connection would leave the last answer standing.
    networkMode: "always",
  });

  const networksQuery = useQuery({
    queryKey: ["networks", mode, apiBaseUrl],
    queryFn: () => api.listNetworks(),
  });

  // The next Demo session uses the same IDs again, so an ID alone can name another payment.
  const isExpiredDemoLink =
    mode === "demo" && Boolean(pendingTxId) && pendingDemoSession !== getDemoSession();
  const deepLinkedTransferQuery = useQuery({
    queryKey: ["transfer", mode, apiBaseUrl, pendingTxId, pendingDemoSession],
    queryFn: () => api.getTransfer(pendingTxId!),
    enabled: Boolean(pendingTxId) && !isExpiredDemoLink && typeof api.getTransfer === "function",
    retry: false,
  });

  const isNetworkValidationPending = networksQuery.isPending;
  const networks = networksQuery.data;
  const isRequestedNetworkInvalid = Boolean(
    networks && networks.length > 0 && !networks.some((n) => n.id === networkId),
  );

  useEffect(() => {
    if (!networks || networks.length === 0) return;
    if (isRequestedNetworkInvalid) {
      setNetworkId(networks[0].id);
      setActiveTransfer(null);
      if (!isExpiredDemoLink) setPendingTxId(null);
      setScopeEpoch((n) => n + 1);
    }
  }, [
    networksQuery.data,
    networkId,
    setNetworkId,
    setActiveTransfer,
    setPendingTxId,
    setScopeEpoch,
  ]);

  const selectTransfer = (tx: TransferResponse) => {
    setActiveTransfer(tx);
    setPendingTxId(null);
  };

  // A link or a lookup can name a payment of another network. It opens in its own network, so that its
  // graph, its directory and Resolve never stand under a network it does not belong to.
  const openTransfer = (tx: TransferResponse) => {
    if (tx.networkId !== networkId) {
      if (networks && networks.length > 0 && !networks.some((n) => n.id === tx.networkId)) {
        setPendingTxId(null);
        showToast(
          `${tx.transactionId} belongs to network ${tx.networkId}, which is not available here.`,
          "warning",
        );
        return;
      }
      setNetworkId(tx.networkId);
      setScopeEpoch((n) => n + 1);
      showToast(`${tx.transactionId} belongs to network ${tx.networkId}. Switched to it.`, "info");
    }
    selectTransfer(tx);
  };

  const upsertTransfer = (tx: TransferResponse) => {
    selectTransfer(tx);
    queryClient.invalidateQueries({ queryKey: ["transfers"] });
  };

  // Async results reach the shell through callbacks created by the render that started the
  // request. Apply them only if mode, origin and network still match that render.
  // scopeEpoch changes on every scope-affecting action, including ones that keep mode, origin
  // and network the same (Reset, token change, switching away and back).
  const scopeKey = `${mode}\u0000${apiBaseUrl}\u0000${networkId}\u0000${scopeEpoch}`;
  const scopeKeyRef = useRef(scopeKey);
  useLayoutEffect(() => {
    scopeKeyRef.current = scopeKey;
  }, [scopeKey]);
  const isCurrentScope = () => scopeKeyRef.current === scopeKey;
  // The holds of the Cards view stay here while another view is open, and end with their scope.
  const [cards, setCards] = useState({ scope: scopeKey, session: NO_CARDS });
  const sessionOf = (held: typeof cards) => (held.scope === scopeKey ? held.session : NO_CARDS);
  const changeCards = (change: (session: CardSession) => CardSession) => {
    if (!isCurrentScope()) return;
    setCards((held) => {
      const session = change(sessionOf(held));
      return session === held.session ? held : { scope: scopeKey, session };
    });
  };
  const bumpScope = () => setScopeEpoch((n) => n + 1);

  const [runChange, setRunChange] = useState<RunChange | null>(null);
  useEffect(() => setRunChange(null), [mode, apiBaseUrl]);
  const run = useSimulationRun(activeTransfer, (before, now) => {
    // One of another run was opened as history, or was already sent in the new run.
    const isKept = Boolean(activeTransfer?.simulationRunId && activeTransfer.simulationRunId !== before);
    if (!isKept) setActiveTransfer(null);
    bumpScope();
    RUN_QUERIES.forEach((key) => void queryClient.resetQueries({ queryKey: [key] }));
    setRunChange((earlier) => ({
      before,
      now,
      closedPayment: (isKept ? undefined : activeTransfer?.transactionId) ?? earlier?.closedPayment,
    }));
  });

  const upsertTransferInScope = (tx: TransferResponse) => {
    if (!isCurrentScope()) {
      queryClient.invalidateQueries({ queryKey: ["transfers"] });
      return;
    }
    upsertTransfer(tx);
  };
  const openTransferInScope = (tx: TransferResponse) => {
    if (isCurrentScope()) openTransfer(tx);
  };
  const activeTransferIdRef = useRef(activeTransfer?.transactionId);
  useLayoutEffect(() => {
    activeTransferIdRef.current = activeTransfer?.transactionId;
  }, [activeTransfer]);
  // A Resolve can end after its view was left. The view that is open now shows the same transfer.
  const finishLeftResolve = (tx: TransferResponse) => {
    if (!isCurrentScope() || activeTransferIdRef.current !== tx.transactionId) return;
    upsertTransfer(tx);
    queryClient.invalidateQueries({ queryKey: ["trace", mode, apiBaseUrl, tx.transactionId] });
    queryClient.invalidateQueries({ queryKey: ["card"] });
    showToast(...transferOutcome(tx, true));
  };
  const failLeftResolve = (transactionId: string, error: unknown) => {
    if (!isCurrentScope() || activeTransferIdRef.current !== transactionId) return;
    const reason = formatMutationError(error, "Resolve failed", Boolean(getStoredOperatorToken()));
    showToast(
      `Could not resolve transfer ${transactionId}: ${reason}`,
      isOperatorGuardError(error) ? "warning" : "error",
    );
  };

  useEffect(() => {
    if (!pendingTxId || isExpiredDemoLink) return;
    if (isNetworkValidationPending || isRequestedNetworkInvalid) return;
    if (deepLinkedTransferQuery.data) {
      openTransfer(deepLinkedTransferQuery.data);
    } else if (deepLinkedTransferQuery.isError && mode === "live") {
      showToast(`Could not load transfer ${pendingTxId} from URL`, "warning");
      setPendingTxId(null);
    }
  }, [
    pendingTxId,
    isExpiredDemoLink,
    deepLinkedTransferQuery.data,
    deepLinkedTransferQuery.isError,
    mode,
    apiBaseUrl,
    isNetworkValidationPending,
    isRequestedNetworkInvalid,
    setActiveTransfer,
    setPendingTxId,
    showToast,
  ]);

  const handleModeChange = (nextMode: ConnectionMode) => {
    onModeChange(nextMode);
    setIsUrlPopoverOpen(false);
    setFocusTokenOnOpen(false);
    setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
    setActiveTransfer(null);
    setPendingTxId(null);
    setNetworkId("sandbox");
    bumpScope();
    queryClient.clear();
    showToast(`Switched to ${nextMode === "live" ? "Live API" : "Demo"} mode`, "info");
  };

  // A reset still waiting for its task ends with the Demo view: the callback changes the shell.
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => () => clearTimeout(resetTimerRef.current), [mode]);

  const handleResetDemo = () => {
    if (
      hasDemoChanges() &&
      !window.confirm(
        "Reset Demo? This removes its payments, fault rules, card holds and added institutions and networks, and restores the starting banks, balances and virtual clock.",
      )
    ) {
      return;
    }
    // A mutation reaches the Demo adapter some microtasks after its click. Resetting in a new task
    // lets a change clicked just before Reset be queued first, so that the reset drops it.
    clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      resetDemoEngine();
      // The views must be in the new scope before a dropped change reports its error.
      flushSync(() => {
        setActiveTransfer(null);
        setPendingTxId(null);
        setNetworkId("sandbox");
        bumpScope();
      });
      queryClient.invalidateQueries();
      showToast("Demo balances, faults, and history reset", "info");
    }, 0);
  };

  // As after a reset, the views must be in the new scope before a dropped change reports its error.
  const handleDemoRestored = () => {
    flushSync(() => {
      setActiveTransfer(null);
      setPendingTxId(null);
      bumpScope();
    });
    queryClient.invalidateQueries();
  };

  const handleSaveLiveConnection = (trimmedUrl: string, trimmedToken: string) => {
    const persisted = setStoredApiBaseUrl(trimmedUrl);
    onApiBaseUrlChange(trimmedUrl);
    setStoredOperatorToken(trimmedToken);
    setOperatorToken(trimmedToken);
    setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
    setIsUrlPopoverOpen(false);
    setFocusTokenOnOpen(false);
    setActiveTransfer(null);
    setPendingTxId(null);
    bumpScope();
    queryClient.invalidateQueries();
    const sessionNote =
      persisted === false ? " (this session only; browser storage unavailable)" : "";
    showToast(
      trimmedToken
        ? `Live API updated (${trimmedUrl || "default (proxy)"} · session token set)${sessionNote}`
        : `API Base URL updated: ${trimmedUrl || "default (proxy)"}${sessionNote}`,
      "info",
    );
  };

  const handleClearOperatorToken = () => {
    clearStoredOperatorToken();
    setOperatorToken("");
    setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
    setActiveTransfer(null);
    setPendingTxId(null);
    bumpScope();
    queryClient.invalidateQueries();
    showToast("Cleared session operator token", "info");
  };

  const handleDisconnectLive = () => {
    clearStoredOperatorToken();
    setOperatorToken("");
    setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
    setIsUrlPopoverOpen(false);
    setFocusTokenOnOpen(false);
    onModeChange("demo");
    setActiveTransfer(null);
    setPendingTxId(null);
    setNetworkId("sandbox");
    bumpScope();
    queryClient.clear();
    showToast("Disconnected Live API and cleared session token", "info");
  };

  const handleOpenLiveAuth = () => {
    setFocusTokenOnOpen(true);
    setIsUrlPopoverOpen(true);
  };

  const renderNavLinks = () => (
    <nav className="flex-1 space-y-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setSidebarOpen(false);
            }}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition",
              active
                ? "bg-signal-500/15 text-signal-700 dark:text-signal-300"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70",
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") setSidebarOpen(false);
          }}
          className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm md:hidden"
        />
      )}

      {/* Mobile Drawer Sidebar */}
      <aside
        id="mobile-nav-drawer"
        aria-label="Mobile navigation"
        // Closed, it is off screen, and Tab must not go there.
        inert={!sidebarOpen}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white p-3 shadow-2xl transition-transform duration-200 ease-in-out dark:border-slate-800 dark:bg-slate-900 md:hidden",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="mb-5 flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-signal-600 text-white dark:bg-signal-500 dark:text-slate-950">
              <GitFork className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">FinSim</div>
              <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                Cockpit v0.1
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close menu"
            title="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {renderNavLinks()}
      </aside>

      {/* Desktop Persistent Sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/60 md:flex">
        <div className="mb-5 flex items-center gap-2 px-2 pt-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-signal-600 text-white dark:bg-signal-500 dark:text-slate-950">
            <GitFork className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">FinSim</div>
            <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
              Cockpit v0.1
            </div>
          </div>
        </div>

        {renderNavLinks()}
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="relative flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Hamburger button on mobile */}
            <button
              ref={menuTriggerRef}
              type="button"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-expanded={sidebarOpen}
              aria-controls="mobile-nav-drawer"
              aria-label="Open menu"
              className="mr-1 rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 md:hidden"
              title="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              FinSim Cockpit
            </h1>

            {(networksQuery.data?.length ?? 0) > 1 ? (
              <>
                <label
                  htmlFor="active-network"
                  className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400"
                >
                  network:
                </label>
                <select
                  id="active-network"
                  name="networkId"
                  value={networkId}
                  onChange={(e) => {
                    setActiveTransfer(null);
                    setPendingTxId(null);
                    setNetworkId(e.target.value);
                    bumpScope();
                  }}
                  className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                >
                  {(networksQuery.data ?? []).map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400">
                  network:
                </span>
                <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800">
                  {networkId}
                </span>
              </>
            )}
            <SyntheticBadge />
            <nav aria-label="Public site links" className="flex items-center gap-3 pl-1 text-xs">
              <a
                href={`${PUBLIC_SITE_URL}/docs/`}
                className="font-medium text-slate-600 underline-offset-4 transition hover:text-slate-900 hover:underline dark:text-slate-300 dark:hover:text-white"
              >
                Docs
              </a>
              <a
                href={`${PUBLIC_SITE_URL}/`}
                className="font-medium text-slate-600 underline-offset-4 transition hover:text-slate-900 hover:underline dark:text-slate-300 dark:hover:text-white"
              >
                Home
              </a>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Virtual Clock Readout & Controls */}
            <VirtualClockWidget
              mode={mode}
              apiBaseUrl={apiBaseUrl}
              operatorToken={operatorToken}
              isCurrentScope={isCurrentScope}
              run={run}
              onResetDemo={handleResetDemo}
              onDemoRestored={handleDemoRestored}
            />

            {/* Dual-Mode Switcher */}
            <div
              role="group"
              aria-label="Connection mode"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <button
                type="button"
                aria-pressed={mode === "demo"}
                onClick={() => handleModeChange("demo")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-medium transition",
                  mode === "demo"
                    ? "bg-white text-slate-900 shadow-sm dark:bg-signal-500 dark:text-slate-950"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200",
                )}
              >
                Demo Mode
              </button>
              <button
                type="button"
                aria-pressed={mode === "live"}
                onClick={() => handleModeChange("live")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-medium transition",
                  mode === "live"
                    ? "bg-white text-slate-900 shadow-sm dark:bg-emerald-700 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200",
                )}
              >
                Live API
              </button>
            </div>

            {/* Live Mode Health Status, Read-Only Badge & Connection Popover */}
            {mode === "live" && (
              <LiveApiControl
                apiBaseUrl={apiBaseUrl}
                operatorToken={operatorToken}
                health={healthQuery.status}
                connectionProblem={healthQuery.error?.message}
                guardState={guardState}
                isOpen={isUrlPopoverOpen}
                focusTokenOnOpen={focusTokenOnOpen}
                onOpenChange={(open) => {
                  setIsUrlPopoverOpen(open);
                  if (!open) {
                    setFocusTokenOnOpen(false);
                  }
                }}
                onSaveConnection={handleSaveLiveConnection}
                onClearToken={handleClearOperatorToken}
                onDisconnect={handleDisconnectLive}
              />
            )}

            {mode === "demo" && (
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Reset Demo balances, faults, and transfers"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            )}

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              title="Toggle theme"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-5">
          {pendingTxId && mode === "demo" && (isExpiredDemoLink || deepLinkedTransferQuery.isError) && (
            <UnavailableDemoPayment
              transactionId={pendingTxId}
              expired={isExpiredDemoLink}
              onDismiss={() => setPendingTxId(null)}
            />
          )}
          {runChange && <SimulationRunChanged change={runChange} onDismiss={() => setRunChange(null)} />}
          {lesson && mode === "live" && (
            <LessonNeedsDemo
              onOpenDemo={() => {
                handleModeChange("demo");
                setTab("workbench");
              }}
              onDismiss={() => setLesson(false)}
            />
          )}
          {tab === "workbench" && (
            <WorkbenchView
              mode={mode}
              networkId={networkId}
              activeTransfer={activeTransfer}
              onTransferCreated={upsertTransferInScope}
              onLeftResolve={finishLeftResolve}
              onLeftResolveError={failLeftResolve}
              onOpenLiveAuth={handleOpenLiveAuth}
              scopeEpoch={scopeEpoch}
              run={run}
              lesson={lesson && mode === "demo"}
              onCloseLesson={() => setLesson(false)}
              onRestartDemo={handleResetDemo}
            />
          )}
          {tab === "cards" && (
            <CardsView
              key={scopeKey}
              mode={mode}
              networkId={networkId}
              session={sessionOf(cards)}
              onSessionChange={changeCards}
              isCurrentScope={isCurrentScope}
              onOpenTransfer={(tx) => {
                if (!isCurrentScope()) return;
                openTransfer(tx);
                setTab("traces");
              }}
              onOpenLiveAuth={handleOpenLiveAuth}
            />
          )}
          {tab === "atm" && <AtmView mode={mode} networkId={networkId} />}
          {tab === "scenarios" && (
            <ScenariosView mode={mode} networkId={networkId} />
          )}
          {tab === "traces" && (
            <TracesView
              mode={mode}
              networkId={networkId}
              selected={activeTransfer}
              onSelect={openTransferInScope}
              onUpdate={openTransferInScope}
              onLeftResolve={finishLeftResolve}
              onLeftResolveError={failLeftResolve}
              scopeEpoch={scopeEpoch}
              run={run}

              onOpenLiveAuth={handleOpenLiveAuth}
            />
          )}
          {tab === "faults" && (
            <FaultsView
              mode={mode}
              isCurrentScope={isCurrentScope}
              onOpenLiveAuth={handleOpenLiveAuth}
            />
          )}
          {tab === "network" && (
            <NetworkView
              mode={mode}
              networkId={networkId}
              onSelectNetwork={(id) => {
                setActiveTransfer(null);
                setPendingTxId(null);
                setNetworkId(id);
                bumpScope();
                showToast(`Switched active network to ${id}`, "info");
              }}
              onOpenLiveAuth={handleOpenLiveAuth}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function UnavailableDemoPayment({
  transactionId,
  expired,
  onDismiss,
}: {
  transactionId: string;
  expired: boolean;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-label="Payment not available"
      className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
    >
      <div className="space-y-0.5">
        <p className="font-semibold">
          Payment <span className="font-mono">{transactionId}</span> is not available
        </p>
        <p>
          {expired
            ? "It belonged to a Demo session that has ended or runs in another tab. Demo payments are kept in one tab until a reload, a Reset or a restored snapshot. A payment of this session can have the same ID, and it is another one."
            : "This Demo session has no payment with this ID."}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 font-medium transition motion-reduce:transition-none hover:bg-amber-500/20"
      >
        Dismiss
      </button>
    </div>
  );
}

function SimulationRunChanged({ change, onDismiss }: { change: RunChange; onDismiss: () => void }) {
  const { before, now, closedPayment } = change;
  return (
    <div
      role="status"
      aria-label={`The simulation run changed from ${before} to ${now}`}
      className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
    >
      <div className="space-y-0.5">
        <p className="font-semibold">
          The simulation run changed from <span className="font-mono">{before}</span> to{" "}
          <span className="font-mono">{now}</span>
        </p>
        {closedPayment && (
          <p>
            Payment <span className="font-mono">{closedPayment}</span> was closed. Look it up by its ID in
            Traces to see it again.
          </p>
        )}
        <p>
          The simulation was reset or restored. If you had just sent a request, check its result before you
          send it again.
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 font-medium transition motion-reduce:transition-none hover:bg-amber-500/20"
      >
        Dismiss
      </button>
    </div>
  );
}

function LessonNeedsDemo({
  onOpenDemo,
  onDismiss,
}: {
  onOpenDemo: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-label="Lesson not started"
      className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"
    >
      <div className="space-y-0.5">
        <p className="font-semibold">The lesson about a lost reply runs in Demo Mode only</p>
        <p>Nothing was sent to the Live API.</p>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onOpenDemo}
          className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 font-semibold transition motion-reduce:transition-none hover:bg-amber-500/20"
        >
          Open it in Demo Mode
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 font-medium transition motion-reduce:transition-none hover:bg-amber-500/20"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

function AppContent() {
  const queryClient = useQueryClient();
  const [initialSearch] = useState(() => window.location.search);
  const initialUrlState = parseCockpitUrlState(initialSearch, DEFAULT_MODE);
  const initialBaseUrl = getStoredApiBaseUrl();

  const [tab, setTab] = useState<TabId>(initialUrlState.tab);
  const [mode, setMode] = useState<ConnectionMode>(initialUrlState.mode);
  const [networkId, setNetworkId] = useState(initialUrlState.networkId);
  const [apiBaseUrl, setApiBaseUrl] = useState(() => initialBaseUrl);
  const [operatorToken, setOperatorToken] = useState(() => getStoredOperatorToken());
  const [guardState, setGuardState] = useState<ReadOnlyGuardState>(
    INITIAL_READ_ONLY_GUARD_STATE,
  );
  const [activeTransfer, setActiveTransfer] = useState<TransferResponse | null>(null);
  const [pendingTxId, setPendingTxId] = useState<string | null>(initialUrlState.txId ?? null);
  const [pendingDemoSession, setPendingDemoSession] = useState(initialUrlState.demoSession);
  const [lesson, setLesson] = useState(initialUrlState.lesson);
  const [scopeEpoch, setScopeEpoch] = useState(0);

  useEffect(() => {
    const nextSearch = buildCockpitSearch(
      {
        tab,
        mode,
        networkId,
        txId: activeTransfer?.transactionId ?? pendingTxId ?? null,
        demoSession: activeTransfer ? getDemoSession() : pendingDemoSession,
        lesson,
      },
      window.location.search,
    );
    if (nextSearch !== window.location.search) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${nextSearch}${window.location.hash}`,
      );
    }
    syncRobotsMeta(evaluateCockpitRobotsContent(initialSearch, nextSearch));
  }, [initialSearch, tab, mode, networkId, activeTransfer?.transactionId, pendingTxId, pendingDemoSession, lesson]);

  useEffect(() => {
    const handlePopState = () => {
      const nextState = parseCockpitUrlState(window.location.search, DEFAULT_MODE);
      setTab(nextState.tab);
      setNetworkId(nextState.networkId);
      setMode((prevMode) => {
        if (prevMode !== nextState.mode) {
          setGuardState(INITIAL_READ_ONLY_GUARD_STATE);
          queryClient.clear();
        }
        return nextState.mode;
      });
      setActiveTransfer(null);
      setPendingTxId(nextState.txId ?? null);
      setPendingDemoSession(nextState.demoSession);
      setLesson(nextState.lesson);
      setScopeEpoch((n) => n + 1);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [apiBaseUrl, queryClient]);

  return (
    <FinSimApiProvider mode={mode} apiBaseUrl={apiBaseUrl}>
      <AppShell
        tab={tab}
        setTab={setTab}
        networkId={networkId}
        setNetworkId={setNetworkId}
        onModeChange={setMode}
        onApiBaseUrlChange={setApiBaseUrl}
        operatorToken={operatorToken}
        setOperatorToken={setOperatorToken}
        guardState={guardState}
        setGuardState={setGuardState}
        activeTransfer={activeTransfer}
        setActiveTransfer={setActiveTransfer}
        pendingTxId={pendingTxId}
        setPendingTxId={setPendingTxId}
        pendingDemoSession={pendingDemoSession}
        lesson={lesson}
        setLesson={setLesson}
        scopeEpoch={scopeEpoch}
        setScopeEpoch={setScopeEpoch}
      />
    </FinSimApiProvider>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}

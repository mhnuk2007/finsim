import type { ConnectionMode } from "@/api/types";

export type CockpitTabId = "workbench" | "traces" | "faults" | "network";

const VALID_TABS: ReadonlySet<string> = new Set<CockpitTabId>([
  "workbench",
  "traces",
  "faults",
  "network",
]);

export interface CockpitUrlState {
  tab: CockpitTabId;
  mode: ConnectionMode;
  networkId: string;
  txId: string | null;
}

export function parseCockpitUrlState(
  search: string,
  defaultMode: ConnectionMode,
): CockpitUrlState {
  const params = new URLSearchParams(search);
  const rawMode = params.get("mode");
  const mode: ConnectionMode =
    rawMode === "live" || rawMode === "demo" ? rawMode : defaultMode;

  const rawTab = params.get("tab");
  const tab: CockpitTabId =
    rawTab && VALID_TABS.has(rawTab) ? (rawTab as CockpitTabId) : "workbench";

  const rawNetwork = params.get("network")?.trim();
  const networkId = rawNetwork || "sandbox";

  const rawTx = params.get("tx")?.trim() || params.get("transactionId")?.trim() || null;

  return {
    tab,
    mode,
    networkId,
    txId: rawTx,
  };
}

export function buildCockpitSearch(state: CockpitUrlState, currentSearch = ""): string {
  const params = new URLSearchParams(currentSearch);
  params.set("tab", state.tab);
  params.set("mode", state.mode);
  params.set("network", state.networkId);
  params.delete("transactionId");
  if (state.txId) {
    params.set("tx", state.txId);
  } else {
    params.delete("tx");
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

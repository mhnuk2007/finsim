import type { ConnectionMode } from "@/api/types";

export type CockpitTabId =
  | "workbench"
  | "cards"
  | "atm"
  | "scenarios"
  | "traces"
  | "faults"
  | "network";

const VALID_TABS: ReadonlySet<string> = new Set<CockpitTabId>([
  "workbench",
  "cards",
  "atm",
  "scenarios",
  "traces",
  "faults",
  "network",
]);

export interface CockpitUrlState {
  tab: CockpitTabId;
  mode: ConnectionMode;
  networkId: string;
  txId: string | null;
  /** The Demo session `txId` belongs to. Its IDs are used again in the next one. */
  demoSession: string | null;
  /** Whether the link asks for the lesson about a lost reply, which runs in Demo Mode only. */
  lesson: boolean;
}

const LESSON = "lost-reply";

export function parseCockpitUrlState(
  search: string,
  defaultMode: ConnectionMode,
): CockpitUrlState {
  const params = new URLSearchParams(search);
  const rawMode = params.get("mode");
  const lesson = params.get("lesson") === LESSON;
  const mode: ConnectionMode =
    rawMode === "live" || rawMode === "demo" ? rawMode : lesson ? "demo" : defaultMode;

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
    demoSession: (mode === "demo" && rawTx && params.get("demoSession")?.trim()) || null,
    lesson,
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
  if (state.mode === "demo" && state.txId && state.demoSession) {
    params.set("demoSession", state.demoSession);
  } else {
    params.delete("demoSession");
  }
  if (state.lesson) {
    params.set("lesson", LESSON);
  } else {
    params.delete("lesson");
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

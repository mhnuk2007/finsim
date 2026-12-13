import { createContext, type ReactNode, useContext, useMemo } from "react";
import { createFinSimApi } from "@/api/client";
import type { ConnectionMode } from "@/api/types";

export interface FinSimApiContextValue {
  api: ReturnType<typeof createFinSimApi>;
  mode: ConnectionMode;
  apiBaseUrl: string;
}

const FinSimApiContext = createContext<FinSimApiContextValue | null>(null);

function readFallbackApiBaseUrl(): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.localStorage?.getItem("finsim.apiBaseUrl")?.trim() ?? "";
  } catch {
    return "";
  }
}

export function FinSimApiProvider({
  mode,
  apiBaseUrl,
  children,
}: {
  mode: ConnectionMode;
  apiBaseUrl: string;
  children: ReactNode;
}) {
  const value = useMemo<FinSimApiContextValue>(
    () => ({
      api: createFinSimApi(mode, apiBaseUrl),
      mode,
      apiBaseUrl,
    }),
    [mode, apiBaseUrl],
  );

  return <FinSimApiContext.Provider value={value}>{children}</FinSimApiContext.Provider>;
}

/**
 * Returns the shared `{ api, mode, apiBaseUrl }` from `FinSimApiProvider`, or falls
 * back to `fallbackMode` / `fallbackBaseUrl` when a view renders standalone (e.g. unit tests).
 */
export function useFinSimApi(
  fallbackMode: ConnectionMode = "demo",
  fallbackBaseUrl?: string,
): FinSimApiContextValue {
  const ctx = useContext(FinSimApiContext);
  const resolvedFallbackBase = fallbackBaseUrl ?? readFallbackApiBaseUrl();

  const fallback = useMemo<FinSimApiContextValue>(
    () => ({
      api: createFinSimApi(fallbackMode, resolvedFallbackBase),
      mode: fallbackMode,
      apiBaseUrl: resolvedFallbackBase,
    }),
    [fallbackMode, resolvedFallbackBase],
  );

  return ctx ?? fallback;
}

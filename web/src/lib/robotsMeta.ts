export type CockpitRobotsDirective = "index, follow" | "noindex, follow";

/**
 * Evaluates `<meta name="robots">` for `/cockpit/` without letting `#282`'s
 * initial default `history.replaceState` (`?tab=workbench&mode=demo&network=sandbox`)
 * falsely trigger `noindex` when Googlebot renders canonical `/cockpit/`.
 */
export function evaluateCockpitRobotsContent(
  initialSearch: string,
  currentSearch: string,
): CockpitRobotsDirective {
  if (initialSearch.trim().length > 0) {
    return "noindex, follow";
  }
  const params = new URLSearchParams(currentSearch);
  if (params.get("tx")?.trim() || params.get("transactionId")?.trim()) {
    return "noindex, follow";
  }
  return "index, follow";
}

export function syncRobotsMeta(content: CockpitRobotsDirective): void {
  if (typeof document === "undefined" || !document.head) {
    return;
  }
  let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "robots";
    document.head.appendChild(meta);
  }
  meta.content = content;
}

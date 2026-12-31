export const REPO_URL = "https://github.com/mhnuk2007/finsim";
export const REPO_BLOB = `${REPO_URL}/blob/main`;
export const REPO_ISSUES = `${REPO_URL}/issues`;
export const REPO_PULLS = `${REPO_URL}/pull`;

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "") ||
  "https://finsim.mhnuk2007.tech";

const RAW_COCKPIT_URL = process.env.NEXT_PUBLIC_COCKPIT_URL?.trim() || "";

export const COCKPIT_URL = RAW_COCKPIT_URL || "http://localhost:3000/";
export const IS_EXTERNAL_COCKPIT = Boolean(RAW_COCKPIT_URL);

export const SITE_TAGLINE = "Break payment networks before real money moves.";
export const SITE_SUBTITLE =
  "An open-source financial network simulator for building, connecting, testing, and understanding distributed payment systems.";

export const NAV_ITEMS = [
  { label: "Product", href: "/product" },
  { label: "Quickstart", href: "/quickstart" },
  { label: "Docs", href: "/docs" },
  { label: "Use Cases", href: "/use-cases" },
  { label: "Academia", href: "/academia" },
  { label: "Roadmap", href: "/roadmap" },
] as const;

export const DOCS_NAV = [
  {
    title: "Documentation Hub",
    href: "/docs",
    summary: "Overview of FinSim guides, contracts, and architecture references.",
  },
  {
    title: "Architecture",
    href: "/docs/architecture",
    summary: "Spring Modulith modules, participant boundaries, PostgreSQL 17, and Compose.",
  },
  {
    title: "finsim/v1 Contract",
    href: "/docs/contract",
    summary: "Four participant endpoints, Idempotency-Key rules, ReasonCode, and finsim verify.",
  },
  {
    title: "UNKNOWN Reconciliation",
    href: "/docs/unknown-reconciliation",
    summary: "ADR 0001 decision table: why a timeout never means a payment failed.",
  },
  {
    title: "Fault Injection & Replay",
    href: "/docs/fault-injection",
    summary: "Deterministic fault rules, seeded PRNG, and finsim/scenario/v1 replay.",
  },
] as const;

/** Keep custom deployment paths and unrelated query parameters. Never inherit a Live transfer. */
function demoLink(base: string, lesson?: string): string {
  const url = new URL(base, SITE_URL);
  url.searchParams.delete("transactionId");
  url.searchParams.delete("tx");
  url.searchParams.set("tab", "workbench");
  url.searchParams.set("mode", "demo");
  url.searchParams.set("network", "sandbox");
  if (lesson) url.searchParams.set("lesson", lesson);
  return url.origin === new URL(SITE_URL).origin && base.startsWith("/")
    ? url.pathname + url.search + url.hash
    : url.href;
}

export const DEMO_HREF = demoLink(COCKPIT_URL);
/** Opens the Workbench with the lesson about a lost reply. Following it sends nothing. */
export const LESSON_HREF = demoLink(COCKPIT_URL, "lost-reply");
export const COCKPIT_HREF = IS_EXTERNAL_COCKPIT ? DEMO_HREF : "/quickstart/";

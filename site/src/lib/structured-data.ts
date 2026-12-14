import { normalizeCanonicalPath } from "@/lib/metadata";
import { DOCS_NAV, REPO_URL, SITE_SUBTITLE, SITE_URL } from "@/lib/site-config";

export interface FaqEntry {
  question: string;
  answer: string;
}

export const HOME_FAQS: readonly FaqEntry[] = [
  {
    question:
      "How does FinSim differ from WireMock or a single-provider payment sandbox?",
    answer:
      "FinSim orchestrates transfers across multiple independent participant services over the finsim/v1 HTTP contract with stateful Idempotency-Key conflict checks, stage-targeted fault injection, a virtual clock, an immutable PostgreSQL double-entry ledger, and deterministic finsim/scenario/v1 replay (--verify-replay), instead of stateless single-endpoint stubbing or a static gateway sandbox.",
  },
  {
    question:
      "Why doesn't a payment timeout trigger an immediate automatic reversal?",
    answer:
      "A transport timeout after submission means the downstream participant may have already committed the credit. Per ADR 0001, FinSim isolates uncertain legs in the UNKNOWN state, rejects unsafe retries with 409 RECONCILIATION_REQUIRED, and queries downstream status forward first before issuing any debit reversal.",
  },
  {
    question:
      "Does FinSim process real money, connect to live payment rails, or provide compliance certification?",
    answer:
      'No. FinSim is Pre-alpha open-source software licensed under Apache 2.0 using synthetic data only ("provenance": "SYNTHETIC"). It does not move real funds, integrate with live banking rails, or confer regulatory or compliance certification.',
  },
  {
    question:
      "What runtimes or languages can implement finsim/v1 participant services?",
    answer:
      "Any HTTP/JSON service implementing the four mandatory finsim/v1 endpoints (health, capabilities, POST /payments, GET /payments/{transactionId}?leg=DEBIT|CREDIT) and passing finsim verify --url can join a FinSim network. The repository includes sample implementations in Java (Spring Boot), Node.js, Python, and Go.",
  },
] as const;

const FINSIM_ORG_ID = `${SITE_URL}/#organization`;
const FINSIM_WEBSITE_ID = `${SITE_URL}/#website`;
const FINSIM_SOFTWARE_ID = `${SITE_URL}/#software`;
const FINSIM_OG_IMAGE_URL = `${SITE_URL}/og-image.png`;

export function fullCanonicalUrl(path: string): string {
  const normalized = normalizeCanonicalPath(path);
  return normalized === "/" ? `${SITE_URL}/` : `${SITE_URL}${normalized}`;
}

export function buildHomeJsonLd(): Record<string, unknown> {
  const homeUrl = fullCanonicalUrl("/");
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": FINSIM_ORG_ID,
        name: "FinSim Contributors",
        url: REPO_URL,
        sameAs: [REPO_URL],
      },
      {
        "@type": "WebSite",
        "@id": FINSIM_WEBSITE_ID,
        name: "FinSim",
        url: homeUrl,
        description: SITE_SUBTITLE,
        publisher: { "@id": FINSIM_ORG_ID },
      },
      {
        "@type": "SoftwareApplication",
        "@id": FINSIM_SOFTWARE_ID,
        name: "FinSim",
        description:
          "Open-source synthetic financial network simulator for testing distributed payment failures, idempotency, fault injection, and UNKNOWN reconciliation.",
        url: homeUrl,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Linux, macOS, Windows (Docker / JVM 21)",
        license: "https://www.apache.org/licenses/LICENSE-2.0",
        codeRepository: REPO_URL,
        softwareVersion: "pre-alpha",
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        image: FINSIM_OG_IMAGE_URL,
        author: { "@id": FINSIM_ORG_ID },
        publisher: { "@id": FINSIM_ORG_ID },
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        url: homeUrl,
        mainEntity: HOME_FAQS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

export function buildDocsJsonLd({
  path,
  title,
  description,
}: {
  path: string;
  title: string;
  description: string;
}): Record<string, unknown> {
  const canonicalPath = normalizeCanonicalPath(path);
  const pageUrl = fullCanonicalUrl(canonicalPath);
  const isDocsHub = canonicalPath === "/docs/";

  const navMatch = DOCS_NAV.find(
    (entry) => normalizeCanonicalPath(entry.href) === canonicalPath,
  );
  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: fullCanonicalUrl("/"),
    },
    {
      "@type": "ListItem",
      position: 2,
      name: "Docs",
      item: fullCanonicalUrl("/docs"),
    },
  ];

  if (!isDocsHub) {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 3,
      name: navMatch?.title ?? title,
      item: pageUrl,
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        "@id": `${pageUrl}#article`,
        headline: title,
        description,
        url: pageUrl,
        mainEntityOfPage: pageUrl,
        image: FINSIM_OG_IMAGE_URL,
        author: {
          "@type": "Organization",
          name: "FinSim Contributors",
          url: REPO_URL,
        },
        publisher: {
          "@type": "Organization",
          name: "FinSim Contributors",
          url: REPO_URL,
        },
        about: [
          { "@type": "Thing", name: "Distributed payment systems" },
          { "@type": "Thing", name: "Financial network simulation" },
        ],
        isPartOf: {
          "@type": "WebSite",
          "@id": FINSIM_WEBSITE_ID,
          name: "FinSim",
          url: fullCanonicalUrl("/"),
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${pageUrl}#breadcrumb`,
        itemListElement: breadcrumbItems,
      },
    ],
  };
}

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CopyCode } from "@/components/CopyCode";
import {
  COCKPIT_HREF,
  IS_EXTERNAL_COCKPIT,
  REPO_BLOB,
  SITE_TAGLINE,
} from "@/lib/site-config";

type HeroMode = "happy" | "unknown" | "resolved";
type BankLang = "java" | "python" | "node" | "go";

const HERO_MODES: Record<
  HeroMode,
  {
    balA: string;
    balB: string;
    legA: string;
    legB: string;
    state: string;
    stateVar: string;
    legBColor: string;
    legBDashed: boolean;
    verdict: string;
  }
> = {
  happy: {
    balA: "$1,000 -> $900.00",
    balB: "$500 -> $600.00",
    legA: "DEBIT $100 OK",
    legB: "CREDIT $100 OK",
    state: "COMPLETED",
    stateVar: "var(--emerald)",
    legBColor: "var(--emerald)",
    legBDashed: false,
    verdict:
      "Standard $100.00 transfer: both bank-a and bank-b confirm cleanly with zero injected faults.",
  },
  unknown: {
    balA: "$1,000 -> $900.00",
    balB: "$600.00 (unacked)",
    legA: "DEBIT $100 OK",
    legB: "ACK LOST",
    state: "UNKNOWN",
    stateVar: "var(--amber)",
    legBColor: "var(--amber)",
    legBDashed: true,
    verdict:
      "bank-b credited $100.00, then its response dropped. FinSim isolates the transfer in UNKNOWN and blocks naive retries with 409 RECONCILIATION_REQUIRED.",
  },
  resolved: {
    balA: "$900.00 (settled)",
    balB: "$600.00 (verified)",
    legA: "DEBIT $100 OK",
    legB: "QUERY VERIFIED",
    state: "COMPLETED",
    stateVar: "var(--emerald)",
    legBColor: "var(--emerald)",
    legBDashed: false,
    verdict:
      "POST /api/v1/transfers/{transactionId}/resolve queries bank-b, confirms the credit already landed, and settles to COMPLETED with zero duplicate credit.",
  },
};

const RECORDER_STEPS = [
  {
    label: "1. bank-a confirms DEBIT",
    tag: "201 Created",
    desc: "FinSim submits the DEBIT leg to bank-a via POST /finsim/v1/payments with an Idempotency-Key. bank-a deducts $100.00 and returns 201 Created (200 OK on replay).",
    code: `POST /finsim/v1/payments
Idempotency-Key: idem-9f2a-debit
{ "direction": "DEBIT", "accountReference": "acct-a-001", "money": { "amount": "100.00", "currency": "USD" }, "reference": "tx_9f2a", "provenance": "SYNTHETIC" }
-> 201 Created { "transactionId": "tx_9f2a", "direction": "DEBIT", "status": "COMPLETED", "provenance": "SYNTHETIC" }`,
  },
  {
    label: "2. FinSim dispatches CREDIT",
    tag: "IN_PROGRESS",
    desc: "With the debit confirmed, FinSim dispatches the $100.00 CREDIT leg to bank-b over POST /finsim/v1/payments.",
    code: `POST /finsim/v1/payments
Idempotency-Key: idem-9f2a-credit
{ "direction": "CREDIT", "accountReference": "acct-b-001", "money": { "amount": "100.00", "currency": "USD" }, "reference": "tx_9f2a", "provenance": "SYNTHETIC" }`,
  },
  {
    label: "3. bank-b credits, response lost",
    tag: "TIMEOUT",
    desc: "bank-b commits the credit internally, but RESPONSE_LOST_AFTER_PROCESSING drops the HTTP acknowledgement before it reaches FinSim.",
    code: `FAULT: RESPONSE_LOST_AFTER_PROCESSING
-> bank-b balance updated to $600.00
-> FinSim socket timeout (no response body received)`,
  },
  {
    label: "4. Transfer enters UNKNOWN",
    tag: "409 BLOCKED",
    desc: "FinSim never guesses that a timeout means failure. It isolates tx_9f2a in UNKNOWN and rejects duplicate retries with 409 RECONCILIATION_REQUIRED.",
    code: `STATE: IN_PROGRESS -> UNKNOWN
POST /api/v1/networks/sandbox/transfers (retry)
-> 409 Conflict { "code": "RECONCILIATION_REQUIRED" }`,
  },
  {
    label: "5. Forward resolution confirms COMPLETED",
    tag: "COMPLETED",
    desc: "Calling POST /api/v1/transfers/tx_9f2a/resolve queries GET /finsim/v1/payments/tx_9f2a?leg=CREDIT, confirms the credit landed, and completes without a duplicate credit.",
    code: `POST /api/v1/transfers/tx_9f2a/resolve
-> GET /finsim/v1/payments/tx_9f2a?leg=CREDIT (COMPLETED)
-> STATE: UNKNOWN -> COMPLETED (zero duplicate credit)`,
  },
];

const SAMPLE_BANKS: Record<
  BankLang,
  {
    label: string;
    path: string;
    framework: string;
    wiring: string;
    cmd: string;
  }
> = {
  java: {
    label: "Java 21",
    path: "samples/bank-java/",
    framework: "Java 21, Spring Boot",
    wiring: "Default bank-a (:9001) and bank-b (:9002) in docker compose up",
    cmd: "finsim verify --url http://localhost:9001",
  },
  python: {
    label: "Python",
    path: "samples/bank-python/",
    framework: "Python 3.11+, FastAPI",
    wiring: "Standalone participant server",
    cmd: "finsim verify --url http://localhost:9003",
  },
  node: {
    label: "Node.js",
    path: "samples/bank-node/",
    framework: "Node.js 20+, TypeScript, Fastify",
    wiring: "Standalone participant server",
    cmd: "finsim verify --url http://localhost:9012",
  },
  go: {
    label: "Go",
    path: "samples/bank-go/",
    framework: "Go 1.22+, standard library net/http",
    wiring: "Standalone participant server",
    cmd: "finsim verify --url http://localhost:9004",
  },
};

function CockpitCtaButton() {
  const classes =
    "inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-semibold hover:bg-[var(--accent-hover)] transition-[background-color,transform] duration-150 hover:-translate-y-0.5 whitespace-nowrap";

  if (IS_EXTERNAL_COCKPIT) {
    return (
      <a href={COCKPIT_HREF} target="_blank" rel="noopener noreferrer" className={classes}>
        <span>Launch Simulation Cockpit</span>
        <ArrowRight className="h-4 w-4" />
      </a>
    );
  }

  return (
    <Link href={COCKPIT_HREF} className={classes}>
      <span>Launch Simulation Cockpit</span>
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

export function HeroFlightDeck() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<HeroMode>("unknown");
  const modeRef = useRef<HeroMode>(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let tick = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const isDark = document.documentElement.classList.contains("dark");
      const activeMode = modeRef.current;
      const isUnknown = activeMode === "unknown";

      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = isDark ? "rgba(152, 166, 160, 0.075)" : "rgba(12, 18, 16, 0.05)";
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const arcs = isUnknown
        ? [
            {
              yBase: h * 0.24,
              amp: 22,
              speed: 0.012,
              dashed: false,
              color: isDark ? "rgba(255, 107, 53, 0.26)" : "rgba(224, 79, 22, 0.16)",
              dot: isDark ? "#ff6b35" : "#e04f16",
            },
            {
              yBase: h * 0.34,
              amp: 15,
              speed: 0.009,
              dashed: true,
              color: isDark ? "rgba(251, 191, 36, 0.26)" : "rgba(180, 83, 9, 0.18)",
              dot: isDark ? "#fbbf24" : "#b45309",
            },
          ]
        : [
            {
              yBase: h * 0.24,
              amp: 20,
              speed: 0.011,
              dashed: false,
              color: isDark ? "rgba(45, 212, 191, 0.26)" : "rgba(15, 118, 110, 0.17)",
              dot: isDark ? "#2dd4bf" : "#0f766e",
            },
            {
              yBase: h * 0.34,
              amp: 14,
              speed: 0.009,
              dashed: false,
              color: isDark ? "rgba(255, 107, 53, 0.2)" : "rgba(224, 79, 22, 0.12)",
              dot: isDark ? "#ff6b35" : "#e04f16",
            },
          ];

      arcs.forEach((arc, idx) => {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = arc.color;
        ctx.lineWidth = 1.5;
        if (arc.dashed) ctx.setLineDash([7, 6]);
        for (let x = 0; x <= w; x += 12) {
          const y = arc.yBase + Math.sin(x * 0.0055 - tick * arc.speed + idx * 1.4) * arc.amp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        const px = ((tick * (1.8 + idx * 0.6)) % (w + 80)) - 40;
        const py = arc.yBase + Math.sin(px * 0.0055 - tick * arc.speed + idx * 1.4) * arc.amp;
        ctx.beginPath();
        ctx.fillStyle = arc.dot;
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      if (!reducedMotion) {
        tick += 1;
        rafId = window.requestAnimationFrame(draw);
      }
    };

    resize();
    draw();
    window.addEventListener("resize", resize);
    const observer = new MutationObserver(() => {
      if (reducedMotion) draw();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    return () => {
      window.removeEventListener("resize", resize);
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const current = HERO_MODES[mode];

  return (
    <section className="relative min-h-[min(86vh,800px)] bg-[var(--bg)] text-[var(--ink)] border-b border-[var(--border)] flex flex-col justify-between pt-28 pb-10 overflow-hidden">
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      <div className="relative z-10 w-full max-w-[1200px] mx-auto px-6 flex-1 flex flex-col justify-between gap-10">
        <div className="max-w-[780px] pt-2">
          <h1 className="text-[clamp(2.75rem,6.2vw,5.25rem)] font-bold leading-[0.96] tracking-[-0.045em] max-w-[15ch]">
            Break payment networks before{" "}
            <span className="text-[var(--accent)]">real money moves.</span>
          </h1>

          <p className="mt-6 text-base text-[var(--muted)] max-w-[50ch] leading-relaxed">
            Connect independent financial services over{" "}
            <code className="font-mono text-[var(--ink)]">finsim/v1</code>, inject timeouts
            and duplicate deliveries, and watch distributed payments reconcile safely.
          </p>

          <div className="mt-6 min-h-[44px]">
            <CockpitCtaButton />
          </div>
        </div>

        <div className="border-t border-[var(--border-strong)] pt-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Hero simulation mode"
              className="inline-flex items-center p-1 rounded-md bg-[var(--surface)] border border-[var(--border)] gap-1"
            >
              {(
                [
                  ["happy", "Happy path"],
                  ["unknown", "UNKNOWN"],
                  ["resolved", "Resolve"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => setMode(key)}
                  className={`px-3 py-1.5 rounded text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                    mode === key
                      ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="font-mono text-sm text-[var(--muted)]">
              Apache 2.0 · Pre-alpha · provenance: SYNTHETIC
            </span>
          </div>

          {/* Rail topology with explicit connector lines and balance transitions */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_minmax(110px,0.55fr)_1fr_minmax(110px,0.55fr)_1fr] items-center gap-2 md:gap-0 tabular-nums">
            <div className="px-4 py-3 rounded-md bg-[var(--surface-elevated)] border border-[var(--border)]">
              <span className="block text-sm font-semibold">bank-a</span>
              <span className="block mt-0.5 font-mono text-sm text-[var(--muted)]">
                {current.balA}
              </span>
            </div>

            <div className="flex md:flex-col items-center justify-center gap-1.5 px-2 py-1">
              <span className="font-mono text-sm text-[var(--emerald)] whitespace-nowrap">
                {current.legA}
              </span>
              <div className="hidden md:flex items-center w-full">
                <div className="h-[2px] flex-1 bg-[var(--emerald)]" />
                <span className="text-[var(--emerald)] leading-none text-sm" aria-hidden="true">
                  &gt;
                </span>
              </div>
            </div>

            <div className="px-4 py-3 rounded-md bg-[var(--surface-elevated)] border border-[var(--accent)]">
              <span className="block text-sm font-semibold">FinSim Hub</span>
              <span
                className="block mt-0.5 font-mono text-sm font-semibold"
                style={{ color: current.stateVar }}
              >
                {current.state}
              </span>
            </div>

            <div className="flex md:flex-col items-center justify-center gap-1.5 px-2 py-1">
              <span
                className="font-mono text-sm whitespace-nowrap"
                style={{ color: current.legBColor }}
              >
                {current.legB}
              </span>
              <div className="hidden md:flex items-center w-full">
                <div
                  className="flex-1"
                  style={{
                    borderTop: current.legBDashed
                      ? `2px dashed ${current.legBColor}`
                      : `2px solid ${current.legBColor}`,
                  }}
                />
                <span
                  className="leading-none text-sm"
                  style={{ color: current.legBColor }}
                  aria-hidden="true"
                >
                  &gt;
                </span>
              </div>
            </div>

            <div className="px-4 py-3 rounded-md bg-[var(--surface-elevated)] border border-[var(--border)]">
              <span className="block text-sm font-semibold">bank-b</span>
              <span className="block mt-0.5 font-mono text-sm text-[var(--muted)]">
                {current.balB}
              </span>
            </div>
          </div>

          <p className="min-h-[2.75rem] text-sm text-[var(--muted)]">{current.verdict}</p>
        </div>
      </div>
      <span className="sr-only">{SITE_TAGLINE}</span>
    </section>
  );
}

export function FlightRecorderWalkthrough() {
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= RECORDER_STEPS.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [playing]);

  const current = RECORDER_STEPS[stepIdx];

  return (
    <section className="py-24 bg-[var(--bg)] border-b border-[var(--border)]">
      <div className="w-full max-w-[1200px] mx-auto px-6">
        <h2 className="type-heading max-w-[24ch]">
          One transaction. Multiple services. Unexpected outcomes.
        </h2>
        <p className="mt-4 text-base text-[var(--muted)] max-w-[58ch]">
          Step through a $100 transfer from{" "}
          <code className="font-mono text-[var(--ink)]">bank-a</code> to{" "}
          <code className="font-mono text-[var(--ink)]">bank-b</code> to see how ADR 0001
          resolves an ambiguous timeout without creating a duplicate credit.
        </p>

        <div className="mt-6">
          <button
            type="button"
            onClick={() => {
              if (!playing && stepIdx === RECORDER_STEPS.length - 1) setStepIdx(0);
              setPlaying((p) => !p);
            }}
            className="px-4 py-2 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-sm font-semibold hover:border-[var(--accent)] transition-colors duration-150"
          >
            {playing ? "Pause sequence" : "Play sequence"}
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] border-y border-[var(--border-strong)]">
          <div
            role="tablist"
            aria-label="ADR 0001 steps"
            className="border-b lg:border-b-0 lg:border-r border-[var(--border)] divide-y divide-[var(--border)]"
          >
            {RECORDER_STEPS.map((s, idx) => (
              <button
                key={s.label}
                type="button"
                role="tab"
                aria-selected={stepIdx === idx}
                onClick={() => {
                  setPlaying(false);
                  setStepIdx(idx);
                }}
                className={`w-full text-left px-5 py-4 flex items-baseline justify-between gap-4 text-base transition-colors duration-150 ${
                  stepIdx === idx
                    ? "bg-[var(--surface-elevated)] text-[var(--ink)] font-bold shadow-[inset_3px_0_0_var(--accent)]"
                    : "text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                }`}
              >
                <span>{s.label}</span>
                <span className="font-mono text-sm">{s.tag}</span>
              </button>
            ))}
          </div>

          <div className="p-8 bg-[var(--surface-elevated)] flex flex-col justify-between gap-6">
            <div>
              <h3 className="text-base font-bold text-[var(--ink)]">{current.label}</h3>
              <p className="mt-2 text-base text-[var(--muted)]">{current.desc}</p>
            </div>
            <CopyCode code={current.code} />
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="pl-4 border-l-2 border-[var(--accent)] text-base font-semibold text-[var(--ink)]">
                A timeout is not proof of failure. Establish the outcome before deciding what
                happens next.
              </p>
              <Link
                href="/docs/unknown-reconciliation"
                className="text-sm font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
              >
                Explore UNKNOWN Reconciliation
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ConformanceBench() {
  const [lang, setLang] = useState<BankLang>("java");
  const bank = SAMPLE_BANKS[lang];

  return (
    <section className="py-24 bg-[var(--surface)] text-[var(--ink)] border-b border-[var(--border)]">
      <div className="w-full max-w-[1200px] mx-auto px-6">
        <h2 className="type-heading max-w-[24ch]">Bring your own financial service.</h2>
        <p className="mt-4 text-base text-[var(--muted)] max-w-[58ch]">
          Implement the four versioned{" "}
          <code className="font-mono text-[var(--ink)]">finsim/v1</code> endpoints in any
          language and check conformance with{" "}
          <code className="font-mono text-[var(--ink)]">finsim verify --url</code>.
        </p>

        <div className="mt-6">
          <div
            role="tablist"
            aria-label="Reference bank language"
            className="inline-flex items-center p-1 rounded-md bg-[var(--bg)] border border-[var(--border)] gap-1"
          >
            {(Object.keys(SAMPLE_BANKS) as BankLang[]).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={lang === key}
                onClick={() => setLang(key)}
                className={`px-3 py-1.5 rounded text-sm font-medium transition-colors duration-150 ${
                  lang === key
                    ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                {SAMPLE_BANKS[key].label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-12 items-start">
          <div>
            <table className="w-full border-collapse text-sm">
              <tbody className="divide-y divide-[var(--border)]">
                <tr>
                  <td className="py-3.5 text-[var(--muted)] w-2/5">Repository path</td>
                  <td className="py-3.5 font-mono font-semibold">{bank.path}</td>
                </tr>
                <tr>
                  <td className="py-3.5 text-[var(--muted)]">Stack</td>
                  <td className="py-3.5 font-semibold">{bank.framework}</td>
                </tr>
                <tr>
                  <td className="py-3.5 text-[var(--muted)]">Runtime wiring</td>
                  <td className="py-3.5 font-semibold">{bank.wiring}</td>
                </tr>
                <tr>
                  <td className="py-3.5 text-[var(--muted)]">Authoritative spec</td>
                  <td className="py-3.5 font-mono font-semibold">
                    <a
                      href={`${REPO_BLOB}/contract/finsim-v1.openapi.yaml`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--accent)] hover:underline"
                    >
                      contract/finsim-v1.openapi.yaml
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="mt-5">
              <CopyCode code={bank.cmd} />
            </div>

            <div className="mt-6">
              <Link
                href="/docs/contract"
                className="text-sm font-semibold text-[var(--accent)] hover:underline"
              >
                Build a FinSim Participant
              </Link>
            </div>
          </div>

          <CopyCode
            code={`# Four required finsim/v1 participant endpoints
GET  /finsim/v1/institution/health
GET  /finsim/v1/institution/capabilities
POST /finsim/v1/payments              # direction: "DEBIT" | "CREDIT"
GET  /finsim/v1/payments/{transactionId}?leg=DEBIT|CREDIT

# Every simulated institution and balance carries:
"provenance": "SYNTHETIC"`}
          />
        </div>
      </div>
    </section>
  );
}

export function CockpitShowcase() {
  const [view, setView] = useState<"trace" | "cli">("trace");

  return (
    <section className="py-24 bg-[var(--bg)] border-b border-[var(--border)]">
      <div className="w-full max-w-[1200px] mx-auto px-6">
        <h2 className="type-heading max-w-[26ch]">
          See distributed transactions, not just API responses.
        </h2>
        <p className="mt-4 text-base text-[var(--muted)] max-w-[58ch]">
          Run the Milestone 1 Simulation Cockpit (<code className="font-mono">web/</code>)
          with zero backend dependencies in Demo Mode, or toggle to Live API against Docker
          Compose.
        </p>

        <div className="mt-6">
          <div
            role="tablist"
            aria-label="Cockpit preview view"
            className="inline-flex items-center p-1 rounded-md bg-[var(--surface)] border border-[var(--border)] gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={view === "trace"}
              onClick={() => setView("trace")}
              className={`px-3 py-1.5 rounded text-sm font-medium transition-colors duration-150 ${
                view === "trace"
                  ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              Trace Waterfall
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "cli"}
              onClick={() => setView("cli")}
              className={`px-3 py-1.5 rounded text-sm font-medium transition-colors duration-150 ${
                view === "cli"
                  ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              Quickstart CLI
            </button>
          </div>
        </div>

        <div className="mt-6 overflow-x-auto">
          {view === "trace" ? (
            <table className="w-full border-collapse text-sm tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border-strong)] text-left text-[var(--muted)]">
                  <th className="py-3 pr-4 font-semibold">Stage</th>
                  <th className="py-3 pr-4 font-semibold">Participant</th>
                  <th className="py-3 pr-4 font-semibold">Offset</th>
                  <th className="py-3 pr-4 font-semibold">Span</th>
                  <th className="py-3 font-semibold">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                <tr>
                  <td className="py-3.5 pr-4 font-mono">TRANSFER_ACCEPTED</td>
                  <td className="py-3.5 pr-4">FinSim Core</td>
                  <td className="py-3.5 pr-4 font-mono">+0 ms</td>
                  <td className="py-3.5 pr-4">
                    <div className="w-36 h-2 rounded bg-[var(--surface)] relative overflow-hidden">
                      <div className="absolute inset-y-0 left-0 w-[14%] bg-[var(--accent)]" />
                    </div>
                  </td>
                  <td className="py-3.5 font-mono">ACCEPTED</td>
                </tr>
                <tr>
                  <td className="py-3.5 pr-4 font-mono">DEBIT_REQUEST</td>
                  <td className="py-3.5 pr-4">bank-a</td>
                  <td className="py-3.5 pr-4 font-mono">+14 ms</td>
                  <td className="py-3.5 pr-4">
                    <div className="w-36 h-2 rounded bg-[var(--surface)] relative overflow-hidden">
                      <div className="absolute inset-y-0 left-[14%] w-[22%] bg-[var(--emerald)]" />
                    </div>
                  </td>
                  <td className="py-3.5 font-mono">200 OK</td>
                </tr>
                <tr>
                  <td className="py-3.5 pr-4 font-mono">CREDIT_REQUEST</td>
                  <td className="py-3.5 pr-4">bank-b</td>
                  <td className="py-3.5 pr-4 font-mono">+38 ms</td>
                  <td className="py-3.5 pr-4">
                    <div className="w-36 h-2 rounded bg-[var(--surface)] relative overflow-hidden">
                      <div className="absolute inset-y-0 left-[36%] w-[38%] bg-[var(--amber)]" />
                    </div>
                  </td>
                  <td className="py-3.5 font-mono text-[var(--amber)]">
                    RESPONSE_LOST -&gt; UNKNOWN
                  </td>
                </tr>
                <tr>
                  <td className="py-3.5 pr-4 font-mono">RESOLVE_QUERY</td>
                  <td className="py-3.5 pr-4">bank-b</td>
                  <td className="py-3.5 pr-4 font-mono">+92 ms</td>
                  <td className="py-3.5 pr-4">
                    <div className="w-36 h-2 rounded bg-[var(--surface)] relative overflow-hidden">
                      <div className="absolute inset-y-0 left-[74%] w-[26%] bg-[var(--emerald)]" />
                    </div>
                  </td>
                  <td className="py-3.5 font-mono text-[var(--emerald)]">COMPLETED</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <CopyCode
              code={`# 1. Start the zero-backend Cockpit in Demo Mode
cd web && npm install && npm run dev

# 2. Or boot PostgreSQL 17 + FinSim API + Java sample banks
docker compose up -d

# 3. Replay a declarative scenario with byte-level verification
finsim scenario run docs/scenarios/lost-credit-timeout-and-recovery.yaml --verify-replay`}
            />
          )}
        </div>

        <div className="mt-8">
          <CockpitCtaButton />
        </div>
      </div>
    </section>
  );
}

"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

interface CopyCodeProps {
  code: string;
  dark?: boolean;
}

export function CopyCode({ code, dark = false }: CopyCodeProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className={`relative rounded-md border font-mono text-sm ${
        dark
          ? "bg-[var(--deck-surface)] border-[var(--deck-border)] text-[var(--deck-ink)]"
          : "bg-[var(--bg)] border-[var(--border)] text-[var(--ink)]"
      }`}
    >
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy code"
        className={`absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-sm font-sans font-medium border transition-colors duration-150 ${
          dark
            ? "border-[var(--deck-border)] text-[var(--deck-muted)] hover:text-[var(--deck-ink)] hover:border-[var(--accent)]"
            : "border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--ink)] hover:border-[var(--accent)]"
        }`}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <pre className="p-4 pr-24 overflow-x-auto leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

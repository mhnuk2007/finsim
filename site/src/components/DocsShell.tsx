"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { DOCS_NAV, REPO_BLOB } from "@/lib/site-config";
import { buildDocsJsonLd } from "@/lib/structured-data";

interface DocsShellProps {
  title: string;
  description: string;
  sourcePath?: string;
  children: React.ReactNode;
}

export function DocsShell({
  title,
  description,
  sourcePath,
  children,
}: DocsShellProps) {
  const pathname = usePathname();
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";

  return (
    <div className="pt-[68px] min-h-screen">
      <JsonLd
        data={buildDocsJsonLd({
          path: normalizedPath,
          title,
          description,
        })}
      />
      <div className="w-full max-w-[1200px] mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-12">
        <aside className="lg:sticky lg:top-[96px] lg:self-start">
          <nav aria-label="Documentation navigation" className="border-t border-[var(--border-strong)]">
            {DOCS_NAV.map((item) => {
              const active = normalizedPath === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`block py-3 px-3 text-sm border-b border-[var(--border)] transition-colors duration-150 ${
                    active
                      ? "bg-[var(--surface-elevated)] font-semibold text-[var(--ink)] shadow-[inset_3px_0_0_var(--accent)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface)]"
                  }`}
                >
                  {item.title}
                </Link>
              );
            })}
          </nav>

          {sourcePath && (
            <div className="mt-6 text-sm text-[var(--muted)]">
              <a
                href={`${REPO_BLOB}/${sourcePath}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[var(--accent)] hover:underline"
              >
                View {sourcePath} on GitHub
              </a>
            </div>
          )}
        </aside>

        <article className="min-w-0 max-w-[74ch] [overflow-wrap:anywhere]">
          <h1 className="text-[clamp(2rem,3.4vw,2.75rem)] font-bold tracking-[-0.03em] leading-[1.1] text-[var(--ink)]">
            {title}
          </h1>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            {description}
          </p>
          <div className="mt-8 space-y-8 text-base text-[var(--ink)] leading-relaxed">
            {children}
          </div>
        </article>
      </div>
    </div>
  );
}

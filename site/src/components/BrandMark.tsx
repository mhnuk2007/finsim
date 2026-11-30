export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[5px] bg-[var(--accent)] text-[var(--accent-ink)] shrink-0 ${className}`}
      aria-hidden="true"
    >
      <svg width="16" height="16" viewBox="0 0 32 32" fill="none">
        <circle cx="9" cy="10" r="2.6" stroke="currentColor" strokeWidth="2.4" />
        <circle cx="9" cy="22" r="2.6" stroke="currentColor" strokeWidth="2.4" />
        <circle cx="23" cy="16" r="2.6" stroke="currentColor" strokeWidth="2.4" />
        <path
          d="M11.6 10h2.4a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-2.4M17 16h3.4"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

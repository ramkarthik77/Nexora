/** STRATUM mark: a top stratum (diamond) over two chevron layers, drawn as strokes in the brand accent. */
export function Logo({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label="STRATUM" fill="none"
      stroke="hsl(var(--brand))" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M24 7 41 16 24 25 7 16Z" fill="hsl(var(--brand) / 0.14)" />
      <path d="M7 24.5 24 33.5 41 24.5" />
      <path d="M7 32.5 24 41.5 41 32.5" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`font-semibold tracking-[0.22em] ${className}`}>STRATUM</span>;
}

/** Full lockup as in the brand reference: mark, wordmark, descriptor, divider, tagline. */
export function BrandLockup() {
  return (
    <div className="flex flex-col items-center text-center">
      <Logo className="size-14" />
      <Wordmark className="mt-5 text-2xl font-medium tracking-[0.28em] text-fg" />
      <p className="mt-2 text-[11px] font-medium uppercase tracking-[0.14em] text-fg-muted">Enterprise Security &amp; Intelligence</p>
      <div className="my-4 h-px w-56 bg-border" />
      <p className="text-sm text-brand">Uncover Everything. Overlook Nothing.</p>
    </div>
  );
}

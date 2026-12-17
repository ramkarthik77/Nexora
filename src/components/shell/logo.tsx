export function Logo({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} role="img" aria-label="Nexora">
      <defs><linearGradient id="nx-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="hsl(var(--accent))" /><stop offset="1" stopColor="hsl(var(--low))" /></linearGradient></defs>
      <rect width="32" height="32" rx="8" fill="url(#nx-g)" />
      <path d="M9 23V9l14 14V9" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="9" r="2" fill="white" /><circle cx="23" cy="23" r="2" fill="white" />
    </svg>
  );
}
